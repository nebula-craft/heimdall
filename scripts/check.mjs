// Run the same checks on PowerShell, macOS and CI. Never download a model or use a real mic.
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const light = process.argv.includes('--no-model')
const venv = resolve('dist/asr/venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const python = existsSync(venv) ? venv : process.platform === 'win32' ? 'python' : 'python3'

function run(command, args, extra = {}) {
  console.log('\n»', command === python ? 'Python' : 'Node', ...args)
  const result = spawnSync(command, args, {
    stdio: 'inherit', env: { ...process.env, HEIMDALL_REAL_ASR: '0', ...extra },
  })
  if (result.error) console.error(result.error.message)
  if (result.status !== 0) process.exit(result.status || 1)
}
const node = (args, env) => run(process.execPath, args, env)

node(['node_modules/typescript/bin/tsc'])
node(['--test', 'tests/core.test.mjs', 'tests/service.test.mjs', 'tests/brief.test.mjs', 'tests/draft.test.mjs'])
run(python, ['tests/pico_test.py', '-v'])
node(['scripts/share.mjs'])
node(['--test', '--test-concurrency=1', 'tests/browser.test.mjs', 'tests/voice.test.mjs', 'tests/pico.test.mjs', 'tests/project.test.mjs'])
node(['--test', 'tests/recovery.test.mjs'])
if (light) {
  console.log('基础回归完成，未运行模型及合成语音测试。')
} else {
  if (![venv, 'dist/asr/demo.wav', 'dist/asr/model/model.int8.onnx', 'dist/asr/model/tokens.txt'].every(existsSync)) {
    console.error('基础回归完成，缺少本机识别器或合成样本。请查阅 workers/audio/README.md。')
    process.exit(1)
  }
  run(python, ['workers/audio/test_transcribe.py', '-v'])
  node(['--test', 'tests/asr-quality.test.mjs'])
  node(['--test', 'tests/asr.test.mjs'])
  node(['--test', 'tests/recovery.test.mjs'], { HEIMDALL_REAL_ASR: '1' })
  if (existsSync('dist/asr/project.wav')) {
    node(['--test', 'tests/project.test.mjs'], { HEIMDALL_REAL_ASR: '1' })
  } else console.log('可选的第二句真实模型回放未运行，缺少 dist/asr/project.wav。')
  console.log('基础回归、本机模型和合成语音回归完成。未使用真人麦克风。')
}
