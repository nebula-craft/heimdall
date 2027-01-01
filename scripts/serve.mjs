import { createVoiceService } from './voice.mjs'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

// Only expose the demo and its compiled modules.
const routes = new Map([
  ['/', ['demo/blog/index.html', 'text/html']],
  ['/style.css', ['demo/blog/style.css', 'text/css']],
  ['/landscape.svg', ['demo/blog/landscape.svg', 'image/svg+xml']],
  ['/demo/blog/inspection.js', ['dist/demo/blog/inspection.js', 'text/javascript']],
  ['/demo/blog/turns.js', ['dist/demo/blog/turns.js', 'text/javascript']],
  ['/demo/blog/project.js', ['dist/demo/blog/project.js', 'text/javascript']],
  ['/packages/core/brief.js', ['dist/packages/core/brief.js', 'text/javascript']],
  ['/demo/blog/app.js', ['dist/demo/blog/app.js', 'text/javascript']],
  ['/packages/audio/voice.js', ['dist/packages/audio/voice.js', 'text/javascript']],
  ['/packages/audio/capture-worklet.js', ['packages/audio/capture-worklet.js', 'text/javascript']],
  ['/packages/core/change.js', ['dist/packages/core/change.js', 'text/javascript']],
  ['/packages/core/operation.js', ['dist/packages/core/operation.js', 'text/javascript']],
  ['/packages/extension/content.js', ['packages/extension/content.js', 'text/javascript']],
  ['/packages/extension/content.css', ['packages/extension/content.css', 'text/css']],
])

export function serve(port, voiceOptions) {
  const recognition = createVoiceService(voiceOptions)
  const server = createServer(async (req, res) => {
    const hosts = ['127.0.0.1', 'localhost'].map(name => name + (req.socket.localPort === 80 ? '' : ':' + req.socket.localPort))
    if (!hosts.includes(req.headers.host)) return res.writeHead(403).end()
    if (req.url === '/api/voice') return recognition.handle(req, res)
    const file = routes.get(req.url)
    if (!file || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404).end()
    try {
      const content = await readFile(new URL('../' + file[0], import.meta.url))
      res.writeHead(200, {
        'Content-Type': file[1] + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'Permissions-Policy': 'microphone=(self), camera=()',
        'Content-Security-Policy': "default-src 'self'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'",
      }).end(content)
    } catch {
      res.writeHead(500).end('Missing demo asset. Run npm run build.')
    }
  })
  server.once('close', recognition.close)
  return server.listen(port, '127.0.0.1')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = serve(Number(process.env.PORT || 4173))
  server.on('listening', () => console.log('Heimdall  http://127.0.0.1:' + server.address().port))
}
