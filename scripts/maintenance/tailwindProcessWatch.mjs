// 用途：持续监控并清理异常增多的 WebStorm Tailwind 相关进程。
// 持续监控 WebStorm Tailwind 语言服务进程，发现后立即清理。
import { execFileSync } from 'node:child_process'

const DEFAULT_INTERVAL_MS = 1000
const DEFAULT_ESCALATE_AFTER_MS = 3000
const MIN_INTERVAL_MS = 250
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
  console.log(`用法: node scripts/maintenance/tailwindProcessWatch.mjs [options]

持续监控并清理 WebStorm Tailwind 语言服务相关进程。

Options:
  --dry-run                    只打印将要清理的进程，不发送信号
  --once                       只扫描一次后退出
  --force                      直接发送 SIGKILL
  --interval-ms=<ms|s>         扫描间隔，默认 ${DEFAULT_INTERVAL_MS}ms
  --escalate-after-ms=<ms|s>   SIGTERM 后仍存在多久升级 SIGKILL，默认 ${DEFAULT_ESCALATE_AFTER_MS}ms
  --help                       显示帮助
`)
}

function parseDurationMs(rawValue, optionName) {
  const value = rawValue.trim()
  const match = value.match(/^(\d+(?:\.\d+)?)(ms|s)?$/)
  if (!match) {
    throw new Error(`${optionName} 需要是毫秒数，或带 ms/s 后缀，例如 1000、1000ms、1s。`)
  }

  const amount = Number(match[1])
  const unit = match[2] ?? 'ms'
  const ms = unit === 's' ? amount * 1000 : amount

  if (!Number.isFinite(ms) || ms <= 0) {
    throw new Error(`${optionName} 需要大于 0。`)
  }

  return Math.round(ms)
}

function parseOptionValue(arg, optionName) {
  const prefix = `${optionName}=`
  if (!arg.startsWith(prefix)) return null

  return arg.slice(prefix.length)
}

function parseArgs(argv) {
  const options = {
    dryRun: false,
    once: false,
    force: false,
    intervalMs: DEFAULT_INTERVAL_MS,
    escalateAfterMs: DEFAULT_ESCALATE_AFTER_MS,
    help: false,
  }

  for (const arg of argv) {
    if (arg === '--dry-run') {
      options.dryRun = true
      continue
    }

    if (arg === '--once') {
      options.once = true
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

    const intervalValue = parseOptionValue(arg, '--interval-ms')
    if (intervalValue !== null) {
      options.intervalMs = parseDurationMs(intervalValue, '--interval-ms')
      continue
    }

    const escalateAfterValue = parseOptionValue(arg, '--escalate-after-ms')
    if (escalateAfterValue !== null) {
      options.escalateAfterMs = parseDurationMs(escalateAfterValue, '--escalate-after-ms')
      continue
    }

    throw new Error(`未知参数: ${arg}`)
  }

  if (options.intervalMs < MIN_INTERVAL_MS) {
    throw new Error(`--interval-ms 不能低于 ${MIN_INTERVAL_MS}ms，避免 watch 自身制造压力。`)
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

function pruneSeenProcesses(seenSignals, targets) {
  const livePids = new Set(targets.map(({ processInfo }) => processInfo.pid))

  for (const pid of seenSignals.keys()) {
    if (!livePids.has(pid)) {
      seenSignals.delete(pid)
    }
  }
}

function chooseSignal(options, seenSignal, now) {
  if (options.force) return 'SIGKILL'

  if (seenSignal && now - seenSignal.firstSignalAt >= options.escalateAfterMs) {
    return 'SIGKILL'
  }

  return 'SIGTERM'
}

function shouldSendSignal(seenSignal, signal, now, intervalMs) {
  if (!seenSignal) return true
  if (seenSignal.lastSignal !== signal) return true

  const repeatAfterMs = Math.max(intervalMs, 1000)
  return now - seenSignal.lastSignalAt >= repeatAfterMs
}

function recordSignal(seenSignals, processInfo, signal, now) {
  const seenSignal = seenSignals.get(processInfo.pid)

  seenSignals.set(processInfo.pid, {
    firstSignalAt: seenSignal?.firstSignalAt ?? now,
    lastSignalAt: now,
    lastSignal: signal,
  })
}

function formatMs(ms) {
  return ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`
}

function timestamp() {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false })
}

function formatProcess(processInfo) {
  return `${processInfo.pid.toString().padStart(6)}  ${processInfo.elapsed.padStart(8)}  ${processInfo.command}`
}

function cleanTargets(options, seenSignals) {
  const targets = readTargets()
  pruneSeenProcesses(seenSignals, targets)

  if (!targets.length) {
    return 0
  }

  const now = Date.now()

  for (const { kind, processInfo } of targets) {
    const seenSignal = seenSignals.get(processInfo.pid)
    const signal = chooseSignal(options, seenSignal, now)

    if (!shouldSendSignal(seenSignal, signal, now, options.intervalMs)) {
      continue
    }

    if (options.dryRun) {
      console.log(`[${timestamp()}] dry-run ${kind}: ${formatProcess(processInfo)}`)
      recordSignal(seenSignals, processInfo, signal, now)
      continue
    }

    try {
      process.kill(processInfo.pid, signal)
      console.log(`[${timestamp()}] ${signal} ${kind}: ${formatProcess(processInfo)}`)
      recordSignal(seenSignals, processInfo, signal, now)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.log(`[${timestamp()}] 清理失败 ${kind}: ${formatProcess(processInfo)}\n  -> ${message}`)
      recordSignal(seenSignals, processInfo, signal, now)
    }
  }

  return targets.length
}

function installShutdownHandlers() {
  const shutdown = () => {
    console.log('\n已停止 WebStorm Tailwind watch。')
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

let options

try {
  options = parseArgs(process.argv.slice(2))
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  console.error(message)
  console.error('运行 `node scripts/maintenance/tailwindProcessWatch.mjs --help` 查看用法。')
  process.exit(1)
}

if (options.help) {
  printHelp()
  process.exit(0)
}

const seenSignals = new Map()
const mode = options.dryRun ? 'dry-run' : options.force ? 'force' : 'auto'

console.log(
  `WebStorm Tailwind watch 已启动: mode=${mode}, interval=${formatMs(options.intervalMs)}, escalate=${formatMs(
    options.escalateAfterMs
  )}`
)

const firstRunCount = cleanTargets(options, seenSignals)

if (!firstRunCount) {
  console.log('当前没有发现 WebStorm Tailwind 目标进程。')
}

if (options.once) {
  process.exit(0)
}

installShutdownHandlers()
setInterval(() => {
  cleanTargets(options, seenSignals)
}, options.intervalMs)
