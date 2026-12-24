// 用途：在共享时间预算内逐文件隔离运行 Desktop 回归，并记录耗时、失败和未完成用例。
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { qualityDeadline, runQualityProcess } from './qualityProcess.mjs'

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url))
const started = performance.now()
const deadline = qualityDeadline(280_000)
const NativeTests = new Set([
  'tests/scripts/installation/windowsInstaller.test.mjs',
  'tests/src/main/adapters/windows/ApplicationClose.electron.test.mjs',
  'tests/src/main/adapters/windows/BrowserSessionWindows.electron.test.mjs',
  'tests/src/main/adapters/windows/FeatureActions.electron.test.mjs',
  'tests/src/main/browser/BrowserWindow.electron.test.mjs',
  'tests/scripts/browser/navigation-stability.test.mjs',
  'tests/scripts/browser/office-feature-preview.test.mjs',
  'tests/scripts/browser/pptx-chart-layout.test.mjs',
  'tests/scripts/conversation/restart.test.mjs',
  'tests/scripts/conversation/script-packaged.test.mjs',
  'tests/scripts/conversation/script-process.test.mjs',
  'tests/src/renderer/features/onboarding/browser/onboardingBrowser.test.mjs',
  'tests/src/renderer/features/teams/browser/teamPage.test.mjs',
])

function collectTestFiles(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const path = resolve(directory, entry.name)
      return entry.isDirectory() ? collectTestFiles(path) : [path]
    })
    .filter((path) => /\.test\.(?:mjs|ts|tsx)$/u.test(path))
    .sort()
}

function selectRunner(path) {
  const source = readFileSync(path, 'utf8')
  return /\.tsx?$/u.test(path) ||
    path.startsWith(resolve(repositoryRoot, 'tests/src') + sep) ||
    /from\s+['"]bun:test['"]/u.test(source)
    ? 'bun'
    : 'node'
}

const args = process.argv.slice(2).filter((arg) => arg !== '--')
const native = args.includes('--native')
const selectors = args
  .filter((arg) => arg !== '--native')
  .map((arg) => {
    if (arg.startsWith('-')) throw new Error(`Unknown test option: ${arg}`)
    return resolve(repositoryRoot, arg)
  })
const matches = (path, selected) => path === selected || path.startsWith(selected + sep)
const files = collectTestFiles(resolve(repositoryRoot, 'tests'))
  .filter((path) => {
    if (selectors.length) return selectors.some((selected) => matches(path, selected))
    return NativeTests.has(relative(repositoryRoot, path).split(sep).join('/')) === native
  })
  .map((path) => ({ path, bytes: statSync(path).size }))
  // 长集成文件先开跑，避免它在队尾独占一个进程，其他工作槽已经空闲。
  .sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path))
  .map(({ path }) => path)
if (!files.length || selectors.some((selected) => !files.some((path) => matches(path, selected))))
  throw new Error('测试路径没有匹配 tests 内的测试文件')

const results = []
const controller = new AbortController()
const stop = () => controller.abort()
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
let cursor = 0
const environment = { VELAROS_CHECK_DEADLINE: String(deadline) }
if (process.env.VELAROS_CHECK_ARCH_READY !== '1') {
  const build = await runQualityProcess(
    process.platform === 'win32' ? 'bun.exe' : 'bun',
    ['run', '--cwd', 'packages/arch-guard-velaros', 'build'],
    {
      cwd: repositoryRoot,
      deadline,
      signal: controller.signal,
      env: environment,
    }
  )
  if (build.exitCode !== 0 || build.timedOut) {
    console.error(build.output)
    throw new Error('Test prerequisite build failed or exceeded the quality budget')
  }
}

async function worker() {
  while (cursor < files.length && Date.now() < deadline && !controller.signal.aborted) {
    const path = files[cursor++]
    const runner = selectRunner(path)
    const result = await runQualityProcess(
      runner === 'node' ? process.execPath : process.platform === 'win32' ? 'bun.exe' : 'bun',
      runner === 'bun' ? ['test', path] : ['--test', '--test-reporter=spec', path],
      { cwd: repositoryRoot, deadline, signal: controller.signal, env: environment }
    )
    results.push({ path: relative(repositoryRoot, path).split(sep).join('/'), runner, ...result })
    if (result.exitCode !== 0 || result.timedOut)
      console.error(
        `[tests] FAIL ${results.at(-1).path} (${result.durationMs}ms)\n${result.output}`
      )
    if (results.length % 25 === 0) console.info(`[tests] ${results.length}/${files.length}`)
  }
}

// 每个文件仍独占进程，避免 Bun mock 串扰；原生界面集成验收显式串行运行。
await Promise.all(Array.from({ length: native ? 1 : Math.min(4, availableParallelism()) }, worker))
process.removeListener('SIGINT', stop)
process.removeListener('SIGTERM', stop)
const unfinished = files.filter(
  (path) =>
    !results.some((result) => result.path === relative(repositoryRoot, path).split(sep).join('/'))
)
const failed = results.filter((result) => result.exitCode !== 0 || result.timedOut)
const reportDirectory = resolve(repositoryRoot, '.velaros/workspace/checks')
mkdirSync(reportDirectory, { recursive: true })
writeFileSync(
  resolve(reportDirectory, 'tests.json'),
  JSON.stringify(
    { durationMs: Math.round(performance.now() - started), results, unfinished },
    null,
    2
  ) + '\n'
)
for (const result of [...results].sort((a, b) => b.durationMs - a.durationMs).slice(0, 10))
  console.info(`[tests] slow ${result.durationMs}ms ${result.path}`)
console.info(
  `[tests] files=${files.length}, passed=${results.length - failed.length}, failed=${failed.length}, unfinished=${unfinished.length}, durationMs=${Math.round(performance.now() - started)}`
)
if (failed.length || unfinished.length || controller.signal.aborted) process.exitCode = 1
