// 用途：提供 Tailwind language-server 进程发现和清理的共享函数。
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

function readTailwindTargets() {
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

export { formatProcess, readTailwindTargets }
