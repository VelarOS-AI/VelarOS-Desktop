// 清理当前仓库残留的开发相关进程，并支持激进清理模式。
import { classifyProcess, formatProcess, isSelfProcess, readProcesses } from './processShared.mjs'

const args = new Set(process.argv.slice(2))
const aggressive = args.has('--aggressive')
const dryRun = args.has('--dry-run')

const killableKinds = aggressive
  ? new Set(['repo-dev', 'webstorm-tailwind', 'webstorm-tailwind-worker', 'webstorm-js-service', 'typescript-typings'])
  : new Set(['repo-dev'])

const processes = readProcesses()
  .filter((processInfo) => !isSelfProcess(processInfo))
  .filter((processInfo) => {
    const kind = classifyProcess(processInfo)
    return kind && killableKinds.has(kind)
  })
  .sort((left, right) => right.pid - left.pid)

if (!processes.length) {
  console.log('没有需要清理的目标进程。')
  process.exit(0)
}

console.log(dryRun ? '将要清理这些进程（dry-run）:' : '准备清理这些进程:')
processes.forEach((processInfo) => console.log(formatProcess(processInfo)))
console.log('')

if (dryRun) {
  process.exit(0)
}

const killed = []
const failed = []

for (const processInfo of processes) {
  try {
    process.kill(processInfo.pid, 'SIGTERM')
    killed.push(processInfo)
  } catch (error) {
    failed.push({
      processInfo,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

console.log(`已发送 SIGTERM: ${killed.length}`)

if (failed.length) {
  console.log(`失败: ${failed.length}`)
  failed.forEach(({ processInfo, error }) => {
    console.log(`${formatProcess(processInfo)}\n  -> ${error}`)
  })
}

if (aggressive) {
  console.log('')
  console.log('说明：激进模式还会清理 WebStorm 的 Tailwind / TS / Prettier 语言服务进程。')
}
