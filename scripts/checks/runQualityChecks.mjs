// 用途：在四分钟共享预算内运行 Desktop 全部质量门与一次回归测试，汇总全部失败和未完成检查。
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { qualityDeadline, runQualityProcess } from './qualityProcess.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const args = process.argv.slice(2).filter((arg) => arg !== '--')
const scope = args.length === 0 ? 'all' : args[0] === '--scope' && args.length === 2 ? args[1] : ''
if (!['all', 'source', 'tests'].includes(scope)) throw new Error('Expected --scope source|tests')
const deadline = qualityDeadline(240_000)
const started = performance.now()
const controller = new AbortController()
const stop = () => controller.abort()
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
const results = []
const environment = { VELAROS_CHECK_DEADLINE: String(deadline), VELAROS_CHECK_ARCH_READY: '1' }

async function run(name, command, args) {
  const result = await runQualityProcess(command, args, {
    cwd: root,
    deadline,
    signal: controller.signal,
    env: environment,
  })
  results.push({ name, ...result })
  console.info(
    `[check] ${result.exitCode === 0 && !result.timedOut ? 'PASS' : 'FAIL'} ${name} ${result.durationMs}ms`
  )
  if (result.exitCode !== 0 || result.timedOut) console.error(result.output)
  return result.exitCode === 0 && !result.timedOut
}

const bun = process.platform === 'win32' ? 'bun.exe' : 'bun'
const built = await run('architecture build', bun, [
  'run',
  '--cwd',
  'packages/arch-guard-velaros',
  'build',
])
const checks = [
  'check:main-runtime-boundary',
  'check:scripts',
  'check:script-contract',
  'check:typecheck-partitions',
  'check:chat-stream-recovery',
  'check:sibling-sources',
  'check:renderer-agent',
  'check:renderer-model',
  'check:dead-exports',
  'check:unreachable-sources',
  'check:i18n-unused',
  'check:css-modules',
  'check:normalize-keys',
  'check:ipc-surface',
  'check:ipc-risk',
  'check:silent-catch',
  'check:main-user-copy',
]
let cursor = 0
async function staticWorker() {
  while (cursor < checks.length) {
    const name = checks[cursor++]
    await run(name, process.execPath, ['scripts/package-scripts/run.mjs', name])
  }
}

// lint 与四个类型分区单独串行执行，避免堆叠类型程序；独立源码门最多两路。
await Promise.all([
  (async () => {
    if (scope === 'tests') return
    await run('format', process.execPath, ['scripts/package-scripts/run.mjs', 'check:format'])
    await run('lint', process.execPath, ['scripts/package-scripts/run.mjs', 'lint'])
    await run('typecheck', bun, ['run', 'typecheck'])
  })(),
  (async () => {
    if (scope === 'tests') return
    if (built) await run('architecture', bun, ['run', 'arch-guard', 'run'])
    else
      results.push({
        name: 'architecture',
        exitCode: null,
        timedOut: false,
        durationMs: 0,
        output: 'Architecture build failed',
      })
    await Promise.all([staticWorker(), staticWorker()])
  })(),
  (async () => {
    if (scope === 'source') return
    if (built) await run('tests', bun, ['run', 'test'])
    else
      results.push({
        name: 'tests',
        exitCode: null,
        timedOut: false,
        output: 'Architecture build failed',
      })
  })(),
])
process.removeListener('SIGINT', stop)
process.removeListener('SIGTERM', stop)
const directory = resolve(root, '.velaros/workspace/checks')
mkdirSync(directory, { recursive: true })
writeFileSync(
  resolve(directory, 'quality.json'),
  JSON.stringify({ durationMs: Math.round(performance.now() - started), results }, null, 2) + '\n'
)
const failed = results.filter((result) => result.exitCode !== 0 || result.timedOut)
console.info(
  `[check] ${Math.round(performance.now() - started)}ms / 240000ms; failures=${failed.length}`
)
if (failed.length || controller.signal.aborted) process.exitCode = 1
