import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { setImmediate as tick } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createVoiceService } from '../scripts/voice.mjs'

// Drive the real protocol parser and HTTP handler without a port, wall-clock
// guesses about when a worker loaded, or actual audio.
function setup(t, options = {}) {
  const children = []
  function launch() {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new PassThrough(), exitCode: null, signalCode: null,
      frames: [], kill() { this.signalCode = 'SIGTERM' },
      line(obj) { this.stdout.write(JSON.stringify(obj) + '\n') },
    })
    child.stdin.on('data', bytes => {
      assert.equal(bytes.readUInt32LE(), bytes.length - 4)
      child.frames.push(bytes[4])
    })
    children.push(child)
    return child
  }
  const service = createVoiceService({ launch, installed: () => true, ...options })
  t.after(service.close)
  function request(frame) {
    const req = new PassThrough()
    req.method = frame === undefined ? 'GET' : 'POST'
    req.headers = { host: 'localhost', origin: 'http://localhost', 'content-length': '2',
      'content-type': 'application/octet-stream' }
    const res = Object.assign(new EventEmitter(), {
      writeHead(code) { this.status = code; return this },
      end(json) { this.body = JSON.parse(json); this.writableEnded = true },
      cancel() { this.destroyed = true; this.emit('close') },
    })
    res.done = service.handle(req, res)
    req.end(frame === undefined ? undefined : Buffer.from([frame, 0]))
    return res
  }
  async function warm() {
    const get = request()
    const child = children.at(-1)
    child.line({ ready: true })
    await get.done
    assert.deepEqual(get.body, { available: true, generation: children.length })
    return child
  }
  return { request, children, warm, close: service.close }
}

test('冷启动取消两次仍共用第一次预热，丢弃未送出的音频', async t => {
  const { request, children } = setup(t)
  const a = request(1)
  await tick()
  a.cancel()
  const b = request(2)
  await tick()
  b.cancel()
  const c = request(3)
  const ping = request()
  await tick()
  assert.equal(children.length, 1)
  const [child] = children
  child.line({ ready: true })
  await tick()
  assert.deepEqual(child.frames, [3])
  child.line({ text: '第三轮' })
  await Promise.all([a.done, b.done, c.done, ping.done])
  assert.equal(a.body ?? b.body, undefined)
  assert.equal(ping.status, 200)
  assert.deepEqual(c.body, { text: '第三轮', generation: 1 })
})

test('已解码和排队请求分别取消，迟到结果不会错配，队列有界', async t => {
  const { request, warm, children } = setup(t)
  const child = await warm()
  const a = request(1)
  await tick()
  a.cancel()
  const b = request(2)
  await tick()
  b.cancel()
  const c = request(3)
  await tick()
  const overflow = request(4)
  await overflow.done
  assert.deepEqual(overflow.body, { error: 'busy' })
  assert.deepEqual(child.frames, [1])
  child.line({ text: '已取消' })
  await tick()
  assert.deepEqual(child.frames, [1, 3])
  child.stdout.write('{"text":')
  child.stdout.write('"有效"}\r\n')
  await Promise.all([a.done, b.done, c.done])
  assert.equal(a.body ?? b.body, undefined)
  assert.deepEqual(c.body, { text: '有效', generation: 1 })
  assert.equal(children.length, 1)
  assert.equal(child.signalCode, null)
})

test('两个有效请求串行，服务关闭时结清等待，旧请求不重发', async t => {
  const { request, warm, close } = setup(t)
  const child = await warm()
  const a = request(1)
  await tick()
  const b = request(2)
  await tick()
  assert.deepEqual(child.frames, [1])
  child.line({ text: '第一轮' })
  await a.done
  assert.equal(a.body.text, '第一轮')
  assert.deepEqual(child.frames, [1, 2])
  close()
  await b.done
  assert.deepEqual(b.body, { error: 'closed' })
  assert.equal(child.stdin.writableEnded, true)
})

test('模拟 Windows 启动器先退出，旧管道晚关闭不影响新一代', async t => {
  const { request, warm } = setup(t)
  const old = await warm()
  const post = request(1)
  await tick()
  old.emit('exit', 1)
  await post.done
  assert.equal(post.status, 503)
  assert.equal(post.body.error, 'worker_exit')
  assert.ok(old.stdin.destroyed && old.stdout.destroyed)
  const next = await warm()
  old.emit('close', 1)
  old.stdin.emit('error', new Error('old pipe'))
  const success = request(2)
  await tick()
  next.line({ text: '恢复' })
  await success.done
  assert.deepEqual(success.body, { text: '恢复', generation: 2 })
})

test('启动失败、非法消息、超限、解码失败和管道断开均可恢复', async t => {
  const { request, warm, children } = setup(t)
  for (const [failure, code] of [
    [c => c.emit('error', new Error('private path')), 'spawn'],
    [c => c.line({ ready: false }), 'startup'],
    [c => c.stdout.write('null\n'), 'startup'],
    [c => c.stdout.write('{bad}\n'), 'protocol'],
    [c => c.stdout.write('a'.repeat(8193)), 'protocol'],
  ]) {
    const get = request()
    failure(children.at(-1))
    await get.done
    assert.equal(get.status, 503)
    assert.deepEqual(get.body, { error: code })
  }
  for (const code of ['decode', 'worker_io', 'protocol']) {
    const child = await warm()
    const post = request(1)
    await tick()
    if (code === 'worker_io') child.stdout.emit('error', new Error('not public'))
    else child.line(code === 'decode' ? { error: true } : null)
    await post.done
    assert.deepEqual(post.body, { error: code })
  }
  await warm()
})

test('启动和解码超时后解除占用，下轮重新预热', async t => {
  const { request, warm } = setup(t, { startupMs: 30, decodeMs: 30 })
  const get = request()
  await get.done
  assert.deepEqual(get.body, { error: 'startup_timeout' })
  await warm()
  const post = request(1)
  await post.done
  assert.deepEqual(post.body, { error: 'decode_timeout' })
  await warm()
})

test('关闭仍在启动的进程也会唤醒等待者，缺少模型不尝试启动', async t => {
  const { request, close } = setup(t)
  const get = request()
  close()
  await get.done
  assert.deepEqual(get.body, { error: 'closed' })
  const missing = setup(t, { installed: () => false })
  const state = missing.request()
  await state.done
  assert.deepEqual(state.body, { available: false })
  assert.deepEqual(missing.children, [])
})

test('上一帧取消后崩溃，只让未发送的等待帧在下一代执行一次', async t => {
  const { request, warm, children } = setup(t)
  const child = await warm()
  const old = request(1)
  await tick()
  old.cancel()
  const active = request(2)
  await tick()
  child.emit('exit', 1)
  await tick()
  const next = children.at(-1)
  assert.notEqual(child, next)
  next.line({ ready: true })
  await tick()
  assert.deepEqual(child.frames, [1])
  assert.deepEqual(next.frames, [2])
  next.line({ text: '当前' })
  await Promise.all([old.done, active.done])
  assert.deepEqual(active.body, { text: '当前', generation: 2 })
})
