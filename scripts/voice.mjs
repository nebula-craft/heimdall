import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const local = path => fileURLToPath(new URL('../' + path, import.meta.url))
const python = local('dist/asr/venv/' + (process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'))
const workerScript = local('workers/audio/transcribe.py')
const required = [python, workerScript, local('dist/asr/model/model.int8.onnx'), local('dist/asr/model/tokens.txt')]
const maxBytes = 30 * 16_000 * 2
const startupLimitMs = 30_000
const decodeLimitMs = 15_000

export function createVoiceService() {
  let worker
  let busy = false
  let closed = false

  function fail(state, reason = new Error('Local recognition worker stopped')) {
    if (!state || state.closed) return
    state.closed = true
    if (worker === state) worker = undefined
    clearTimeout(state.startupTimer)
    if (!state.readySettled) {
      state.readySettled = true
      state.rejectReady(reason)
    }
    if (state.pending) {
      clearTimeout(state.pending.timer)
      const pending = state.pending
      state.pending = undefined
      pending.reject(reason)
    }
    if (state.child.exitCode === null && state.child.signalCode === null) state.child.kill()
  }

  function startWorker() {
    if (closed) return Promise.reject(new Error('Voice service is closed'))
    if (worker) return worker.ready

    let resolveReady
    let rejectReady
    const ready = new Promise((resolve, reject) => {
      resolveReady = resolve
      rejectReady = reject
    })
    const child = spawn(python, ['-I', workerScript, '--persistent'], {
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const state = {
      child,
      ready,
      resolveReady,
      rejectReady,
      readySettled: false,
      startupTimer: undefined,
      pending: undefined,
      buffer: '',
      closed: false,
    }
    worker = state
    state.startupTimer = setTimeout(() => fail(state, new Error('Recognition worker startup timed out')), startupLimitMs)
    state.startupTimer.unref?.()

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      state.buffer += chunk
      if (state.buffer.length > 8192 && !state.buffer.includes('\n')) {
        fail(state, new Error('Recognition worker response exceeded its limit'))
        return
      }
      let newline
      while ((newline = state.buffer.indexOf('\n')) >= 0) {
        if (newline > 8192) {
          fail(state, new Error('Recognition worker response exceeded its limit'))
          return
        }
        const line = state.buffer.slice(0, newline)
        state.buffer = state.buffer.slice(newline + 1)
        let message
        try {
          message = JSON.parse(line)
        } catch {
          fail(state, new Error('Recognition worker sent invalid JSON'))
          return
        }

        if (!state.readySettled) {
          if (message.ready !== true) {
            fail(state, new Error('Recognition worker could not load its model'))
            return
          }
          clearTimeout(state.startupTimer)
          state.readySettled = true
          state.resolveReady(state)
          continue
        }

        const pending = state.pending
        if (!pending) {
          fail(state, new Error('Recognition worker returned an unexpected response'))
          return
        }
        clearTimeout(pending.timer)
        state.pending = undefined
        if (typeof message.text === 'string') pending.resolve(message.text)
        else pending.reject(new Error('Recognition failed'))
      }
    })
    child.once('error', error => fail(state, error))
    child.once('close', () => {
      if (!state.closed) fail(state)
    })
    child.stdin.on('error', error => fail(state, error))
    return ready
  }

  function recognize(pcm, state) {
    if (state.closed || worker !== state) throw new Error('Recognition worker stopped')
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(state, new Error('Recognition timed out')), decodeLimitMs)
      timer.unref?.()
      state.pending = { resolve, reject, timer }
      const header = Buffer.allocUnsafe(4)
      header.writeUInt32LE(pcm.length)
      state.child.stdin.write(Buffer.concat([header, pcm]), error => {
        if (error) fail(state, error)
      })
    })
  }

  function shutdown() {
    closed = true
    const state = worker
    if (!state) return
    if (state.pending) {
      fail(state, new Error('Voice service closed'))
      return
    }
    worker = undefined
    state.closed = true
    clearTimeout(state.startupTimer)
    state.child.stdin.end()
    const timer = setTimeout(() => {
      if (state.child.exitCode === null && state.child.signalCode === null) state.child.kill()
    }, 1_500)
    timer.unref?.()
    state.child.once('close', () => clearTimeout(timer))
  }

  async function handle(req, res) {
    function reply(code, body = {}) {
      if (!res.destroyed) res.writeHead(code, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      }).end(JSON.stringify(body))
    }

    const available = !closed && required.every(existsSync)
    if (req.method === 'GET') {
      if (!available) return reply(200, { available: false })
      try {
        await startWorker()
        return reply(200, { available: true })
      } catch {
        return reply(503)
      }
    }
    if (req.method !== 'POST') return reply(405)
    if (req.headers.origin !== 'http://' + req.headers.host) return reply(403)
    if (req.headers['content-type'] !== 'application/octet-stream') return reply(415)
    const length = Number(req.headers['content-length'])
    if (!Number.isInteger(length) || length < 2 || length % 2) return reply(400)
    if (length > maxBytes) return reply(413)
    if (!available) return reply(503)
    if (busy) return reply(503)

    busy = true
    const parts = []
    let received = 0
    try {
      for await (const part of req) {
        received += part.length
        if (received > maxBytes || received > length) return reply(received > maxBytes ? 413 : 400)
        parts.push(part)
      }
      if (received !== length) return reply(400)
      if (res.destroyed) return

      const pcm = Buffer.concat(parts, received)
      let activeWorker
      let cancelled = false
      const onClose = () => {
        if (!res.writableFinished) {
          cancelled = true
          if (activeWorker && (activeWorker.pending || !activeWorker.readySettled)) {
            fail(activeWorker, new Error('Request cancelled'))
          }
        }
      }
      res.once('close', onClose)
      try {
        const starting = startWorker()
        activeWorker = worker
        await starting
        if (cancelled || res.destroyed) return
        const text = await recognize(pcm, activeWorker)
        reply(200, { text })
      } catch {
        reply(503)
      } finally {
        res.off('close', onClose)
      }
    } catch {
      reply(400)
    } finally {
      busy = false
    }
  }

  return { handle, close: shutdown }
}
