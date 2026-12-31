import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const local = path => fileURLToPath(new URL('../' + path, import.meta.url))
const python = local('dist/asr/venv/' + (process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'))
const workerScript = local('workers/audio/transcribe.py')
const required = [python, workerScript, local('dist/asr/model/model.int8.onnx'), local('dist/asr/model/tokens.txt')]
const maxBytes = 30 * 16_000 * 2
const launchPython = () => spawn(python, ['-I', workerScript, '--persistent'], {
  stdio: ['pipe', 'pipe', 'ignore'],
})

class VoiceError extends Error {}

// Configuration is injectable only by the server/tests, never by an HTTP client.
export function createVoiceService({
  launch = launchPython, installed = () => required.every(existsSync),
  startupMs = 30_000, decodeMs = 15_000, receiveMs = 10_000,
} = {}) {
  let worker
  let generation = 0
  let closed = false
  let waiting

  function retire(state, code) {
    if (state !== worker) return
    worker = undefined
    clearTimeout(state.timer)
    const reason = new VoiceError(code)
    state.ready.reject(reason)
    state.pending?.reject(reason)
    state.pending = undefined
    // A Windows venv launcher may exit before its interpreter closes the pipes.
    // Do not wait for "close" to invalidate this generation.
    const { child } = state
    if (code === 'closed') {
      child.stdin.end()
      const timer = setTimeout(() => child.kill(), 1500)
      timer.unref()
      child.once('close', () => clearTimeout(timer))
    } else {
      child.stdin.destroy()
      child.stdout.destroy()
      if (child.exitCode === null && child.signalCode === null) child.kill()
    }
  }

  function consume(state, chunk) {
    state.buffer += chunk
    while (worker === state) {
      const end = state.buffer.indexOf('\n')
      if ((end < 0 ? state.buffer.length : end) > 8192) return retire(state, 'protocol')
      if (end < 0) return
      let message
      try {
        message = JSON.parse(state.buffer.slice(0, end))
      } catch {
        return retire(state, 'protocol')
      }
      state.buffer = state.buffer.slice(end + 1)
      clearTimeout(state.timer)
      if (!state.loaded) {
        if (message?.ready !== true) return retire(state, 'startup')
        state.loaded = true
        state.ready.resolve(state)
      } else {
        const job = state.pending
        if (!job) return retire(state, 'protocol')
        if (message?.error === true) return retire(state, 'decode')
        if (typeof message?.text !== 'string') return retire(state, 'protocol')
        state.pending = undefined
        job.resolve(message.text)
      }
    }
  }

  function startWorker() {
    if (closed) throw new VoiceError('closed')
    if (worker) return worker.ready.promise

    let child
    try {
      child = launch()
    } catch {
      throw new VoiceError('spawn')
    }
    const state = worker = {
      child, generation: ++generation, ready: Promise.withResolvers(),
      buffer: '', loaded: false, pending: undefined,
      timer: setTimeout(() => retire(state, 'startup_timeout'), startupMs),
    }
    child.on('error', () => retire(state, 'spawn'))
    child.once('exit', () => retire(state, 'worker_exit'))
    child.once('close', () => retire(state, 'worker_exit'))
    child.stdin.on('error', () => retire(state, 'worker_io'))
    child.stdout.on('error', () => retire(state, 'worker_io'))
    child.stdout.once('end', () => retire(state, 'worker_exit'))
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => consume(state, chunk))
    return state.ready.promise
  }

  function decode(state, pcm) {
    const job = state.pending = Promise.withResolvers()
    state.timer = setTimeout(() => retire(state, 'decode_timeout'), decodeMs)
    const header = Buffer.allocUnsafe(4)
    header.writeUInt32LE(pcm.length)
    try {
      state.child.stdin.write(Buffer.concat([header, pcm]), error => {
        if (error) retire(state, 'worker_io')
      })
    } catch {
      retire(state, 'worker_io')
    }
    return job.promise
  }

  function shutdown() {
    closed = true
    if (worker) retire(worker, 'closed')
  }

  async function handle(req, res) {
    function reply(code, body = {}) {
      if (!res.destroyed && !res.writableEnded) res.writeHead(code, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      }).end(JSON.stringify(body))
    }
    const unavailable = reason => reply(503, {
      error: reason instanceof VoiceError ? reason.message : 'worker_io',
    })
    if (req.method === 'GET') {
      if (closed || !installed()) return reply(200, { available: false })
      try {
        const state = await startWorker()
        if (worker !== state) throw new VoiceError('worker_exit')
        return reply(200, { available: true, generation: state.generation })
      } catch (error) {
        return unavailable(error)
      }
    }
    if (req.method !== 'POST') return reply(405)
    if (req.headers.origin !== 'http://' + req.headers.host) return reply(403)
    if (req.headers['content-type'] !== 'application/octet-stream') return reply(415)
    const length = Number(req.headers['content-length'])
    if (!Number.isInteger(length) || length < 2 || length % 2) return reply(400)
    if (length > maxBytes) return reply(413)
    if (closed || !installed()) return reply(503, { error: closed ? 'closed' : 'missing' })
    if (waiting) return reply(503, { error: 'busy' })

    // One bounded waiting slot, separate from the frame already on the pipe.
    // Disconnect releases the slot immediately. Once written, the worker owns
    // that frame until the matching line is consumed, even if its client left.
    waiting = res
    const parts = []
    const cancelled = () => waiting !== res || res.destroyed
    const receiveTimer = setTimeout(() => req.destroy(), receiveMs)
    const release = () => {
      clearTimeout(receiveTimer)
      if (waiting === res) waiting = undefined
      parts.length = 0
    }
    res.once('close', release)
    try {
      let received = 0
      for await (const part of req) {
        received += part.length
        if (received > length) return reply(400)
        parts.push(part)
      }
      clearTimeout(receiveTimer)
      if (cancelled()) return
      if (received !== length) return reply(400)

      try {
        let state = await startWorker()
        if (cancelled()) return
        if (state.pending) {
          try {
            await state.pending.promise
          } catch (error) {
            // Only the previous frame failed. This one has never been sent.
            if (cancelled()) return
            if (worker === state || closed) throw error
            state = await startWorker()
          }
        }
        if (cancelled()) return
        if (state !== worker) throw new VoiceError('worker_exit')
        const result = decode(state, Buffer.concat(parts, length))
        release()
        const text = await result
        reply(200, { text, generation: state.generation })
      } catch (error) {
        unavailable(error)
      }
    } catch {
      reply(400)
    } finally {
      release()
      res.off('close', release)
    }
  }

  return { handle, close: shutdown }
}
