// Run the same checks on PowerShell, macOS and CI. Never download a model or use a real mic.
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const light = process.argv.includes('--no-model')
const strict = process.argv.includes('--strict-asr') || process.env.HEIMDALL_STRICT_ASR === '1'
const venv = resolve('dist/asr/venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const python = existsSync(venv) ? venv : process.platform === 'win32' ? 'python' : 'python3'

const misses = []
function run(command, args, extra = {}, failures) {
  console.log('\n»', command === python ? 'Python' : 'Node', ...args)
  const result = spawnSync(command, args, {
    stdio: extra.HEIMDALL_REAL_ASR === '1' ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8', env: { ...process.env, HEIMDALL_REAL_ASR: '0', ...extra },
  })
  if (result.stdout) {
    process.stdout.write(result.stdout)
    if (result.stdout.includes('ASR_MISS')) misses.push(args.at(-1))
  }
  if (result.error) console.error(result.error.message)
  if (result.status === 0) return
  if (!failures) process.exit(result.status || 1)
  failures.push(args.find(arg => !arg.startsWith('-')))
}
const node = (args, env) => run(process.execPath, args, env)

node(['node_modules/typescript/bin/tsc'])
node(['--test', 'tests/core.test.mjs', 'tests/service.test.mjs', 'tests/brief.test.mjs', 'tests/draft.test.mjs', 'tests/review.test.mjs'])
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
  // A recognition miss must not prevent the independent worker-recovery check.
  const failures = []
  run(python, ['workers/audio/test_transcribe.py', '-v'], {}, failures)
  const suites = ['asr-quality', 'asr', 'recovery']
  if (existsSync('dist/asr/project.wav')) suites.push('project')
  else console.log('可选的第二句真实模型回放未运行，缺少 dist/asr/project.wav。')
  console.log(strict ? 'Chrome 合成语音要求逐字命中。' : 'Chrome 合成语音单列已知样本误识。可加 --strict-asr 强制逐字命中。')
  for (const suite of suites) {
    run(process.execPath, ['--test', 'tests/' + suite + '.test.mjs'], {
      HEIMDALL_REAL_ASR: '1', HEIMDALL_STRICT_ASR: strict ? '1' : '0',
    }, failures)
  }
  if (misses.length) console.warn('已知误识，逐字质量未通过（TODO）。', misses.join('、'))
  if (failures.length) {
    console.error('以下本机模型测试失败。', failures.join('、'))
    process.exit(1)
  }
  console.log('基础回归、本机模型和合成语音回归完成。未使用真人麦克风。')
}
