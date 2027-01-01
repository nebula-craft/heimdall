import { readFile, writeFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = path => readFile(new URL(path, root), 'utf8')
const [html, css, svg, app, core, operation, voice, brief, project, turns, inspection] = await Promise.all([
  read('demo/blog/index.html'),
  read('demo/blog/style.css'),
  read('demo/blog/landscape.svg'),
  read('dist/demo/blog/app.js'),
  read('dist/packages/core/change.js'),
  read('dist/packages/core/operation.js'),
  read('dist/packages/audio/voice.js'),
  read('dist/packages/core/brief.js'),
  read('dist/demo/blog/project.js'),
  read('dist/demo/blog/turns.js'),
  read('dist/demo/blog/inspection.js'),
])

function replaceOnce(source, marker, replacement) {
  const position = source.indexOf(marker)
  if (position === -1 || position !== source.lastIndexOf(marker)) {
    throw new Error(`Expected exactly one occurrence of ${marker}`)
  }
  return source.slice(0, position) + replacement + source.slice(position + marker.length)
}

const dataUrl = (type, content) => `data:${type};charset=utf-8;base64,${Buffer.from(content).toString('base64')}`
const landscape = dataUrl('image/svg+xml', svg)
const style = replaceOnce(css, "url('/landscape.svg')", `url('${landscape}')`)
const briefUrl = dataUrl('text/javascript', brief)
const projectSource = replaceOnce(project, "'../../packages/core/brief.js'", `'${briefUrl}'`)
const coreUrl = dataUrl('text/javascript', replaceOnce(core, "'./brief.js'", `'${briefUrl}'`))
const operationSource = replaceOnce(operation, "'./change.js'", `'${coreUrl}'`)
const operationUrl = dataUrl('text/javascript', operationSource)
let script = replaceOnce(app, "'../../packages/core/brief.js'", `'${briefUrl}'`)
script = replaceOnce(script, "'../../packages/core/change.js'", `'${coreUrl}'`)
script = replaceOnce(script, "'./inspection.js'", `'${dataUrl('text/javascript', inspection)}'`)
script = replaceOnce(script, "'./turns.js'", `'${dataUrl('text/javascript', turns)}'`)
script = replaceOnce(script, "'./project.js'", `'${dataUrl('text/javascript', projectSource)}'`)
script = replaceOnce(script, "'../../packages/core/operation.js'", `'${operationUrl}'`)

script = replaceOnce(script, "'../../packages/audio/voice.js'", `'${dataUrl('text/javascript', voice)}'`)

if (/<\/script/i.test(script) || /<\/style/i.test(style)) {
  throw new Error('The demo contains a closing tag inside an asset that must be inlined.')
}

let standalone = replaceOnce(html, 'href="/landscape.svg"', `href="${landscape}"`)
standalone = replaceOnce(standalone, '<link rel="stylesheet" href="/style.css">', `<style>\n${style}</style>`)
standalone = replaceOnce(standalone, '<script type="module" src="/demo/blog/app.js"></script>', `<script type="module">\n${script}</script>`)

const output = 'dist/Heimdall-demo.html'
await writeFile(new URL(output, root), standalone)
console.log(`Shareable demo: ${output}`)
