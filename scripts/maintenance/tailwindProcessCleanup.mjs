// 用途：一次性清理 WebStorm Tailwind language-server 相关进程。
// 一次性清理 WebStorm Tailwind 语言服务相关进程。
import { execFileSync } from 'node:child_process'

const TARGETS = [
  {
    kind: 'webstorm-tailwind',
    marker: '/Applications/WebStorm.app/Contents/plugins/tailwindcss/server/bin/tailwindcss-language-server',
  },
  {
    kind: 'webstorm-tailwind-worker',
    marker: '/Applications/WebStorm.app/Contents/plugins/tailwindcss/server/bin/oxide-helper.js',
  },
]
const SELF_MARKERS = new Set(['tailwindProcessCleanup.mjs', 'tailwindProcessWatch.mjs'])

function printHelp() {
  console.log(`用法: node scripts/maintenance/tailwindProcessCleanup.mjs [options]

一次性清理 WebStorm Tailwind 语言服务相关进程。

Options:
  --dry-run   只打印目标进程，不发送信号
  --force     直接发送 SIGKILL，默认发送 SIGTERM
  --help      显示帮助
`)
}

function parseArgs(argv) {
  const options = {
    dryRun: false,
    force: false,
    help: false,
  }

  for (const arg of argv) {
    if (arg === '--dry-run') {
      options.dryRun = true
      continue
    }

    if (arg === '--force') {
      options.force = true
      continue
    }

    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }

    throw new Error(`未知参数: ${arg}`)
  }

  return options
}

function readProcesses() {
  const output = execFileSync('ps', ['-axo', 'pid=,ppid=,stat=,etime=,command='], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()

  if (!output) return []

  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+)$/)
      if (!match) return null

      return {
        pid: Number(match[1]),
        ppid: Number(match[2]),
        stat: match[3],
        elapsed: match[4],
        command: match[5],
      }
    })
    .filter(Boolean)
}

function isSelfProcess(processInfo) {
  if (processInfo.pid === process.pid || processInfo.pid === process.ppid) {
    return true
  }

  for (const marker of SELF_MARKERS) {
    if (processInfo.command.includes(marker)) {
      return true
    }
  }

  return false
}

function classifyTarget(processInfo) {
  return TARGETS.find((target) => processInfo.command.includes(target.marker))?.kind ?? null
}

function readTargets() {
  return readProcesses()
    .filter((processInfo) => !isSelfProcess(processInfo))
    .map((processInfo) => ({
      kind: classifyTarget(processInfo),
      processInfo,
    }))
    .filter((entry) => entry.kind)
    .sort((left, right) => right.processInfo.pid - left.processInfo.pid)
}

function formatProcess(processInfo) {
  return `${processInfo.pid.toString().padStart(6)}  ${processInfo.elapsed.padStart(8)}  ${processInfo.command}`
}

let options

try {
  options = parseArgs(process.argv.slice(2))
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  console.error(message)
  console.error('运行 `node scripts/maintenance/tailwindProcessCleanup.mjs --help` 查看用法。')
  process.exit(1)
}

if (options.help) {
  printHelp()
  process.exit(0)
}

const targets = readTargets()

if (!targets.length) {
  console.log('没有发现 WebStorm Tailwind 目标进程。')
  process.exit(0)
}

console.log(options.dryRun ? '将要清理这些 WebStorm Tailwind 进程（dry-run）:' : '准备清理这些 WebStorm Tailwind 进程:')
targets.forEach(({ kind, processInfo }) => {
  console.log(`[${kind}] ${formatProcess(processInfo)}`)
})
console.log('')

if (options.dryRun) {
  process.exit(0)
}

const signal = options.force ? 'SIGKILL' : 'SIGTERM'
const killed = []
const failed = []

for (const { processInfo } of targets) {
  try {
    process.kill(processInfo.pid, signal)
    killed.push(processInfo)
  } catch (error) {
    failed.push({
      processInfo,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

console.log(`已发送 ${signal}: ${killed.length}`)

if (failed.length) {
  console.log(`失败: ${failed.length}`)
  failed.forEach(({ processInfo, error }) => {
    console.log(`${formatProcess(processInfo)}\n  -> ${error}`)
  })
}
