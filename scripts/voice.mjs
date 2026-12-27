import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const local = path => fileURLToPath(new URL('../' + path, import.meta.url))
const python = local('dist/asr/venv/' + (process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'))
const worker = local('workers/audio/transcribe.py')
const required = [python, worker, local('dist/asr/model/model.int8.onnx'), local('dist/asr/model/tokens.txt')]
const limit = 30 * 16_000 * 2
let busy = false

export async function voice(req, res) {
  function reply(code, body = {}) {
    if (!res.destroyed) res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    }).end(JSON.stringify(body))
  }

  const available = required.every(existsSync)
  if (req.method === 'GET') return reply(200, { available })
  if (req.method !== 'POST') return reply(405)
  if (req.headers.origin !== 'http://' + req.headers.host) return reply(403)
  if (req.headers['content-type'] !== 'application/octet-stream') return reply(415)
  const length = Number(req.headers['content-length'])
  if (!Number.isInteger(length) || length < 2 || length % 2) return reply(400)
  if (length > limit) return reply(413)
  if (!available || busy) return reply(503)
  const parts = []
  try {
    for await (const part of req) parts.push(part)
  } catch {
    return reply(400)
  }
  if (res.destroyed) return
  if (busy) return reply(503)
  busy = true
  // One bounded, short-lived local process. No temporary audio files or transcript logs.
  const child = spawn(python, ['-I', worker], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 15_000 })
  res.on('close', () => { if (!res.writableFinished) child.kill() })
  let output = ''
  child.stdout.setEncoding('utf8').on('data', chunk => {
    output += chunk
    if (output.length > 8192) child.kill()
  })
  child.on('error', () => { /* A failed start also emits close. */ })
  child.stdin.on('error', () => { child.kill() })
  child.once('close', code => {
    busy = false
    try {
      if (code !== 0) return reply(503)
      const { text } = JSON.parse(output)
      if (typeof text === 'string') return reply(200, { text })
    } catch { /* Do not send diagnostics or local paths to the page. */ }
    reply(502)
  })
  child.stdin.end(Buffer.concat(parts))
}
