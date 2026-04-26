// 提供进程巡检相关的共享方法，供 doctor 和 cleanup 脚本复用。
import { execFileSync } from 'node:child_process'

export const ROOT_DIR = process.cwd()
export const SELF_MARKERS = new Set([
  'processDoctor.mjs',
  'processCleanup.mjs',
  'node_modules/typescript/bin/tsc --noEmit -p tsconfig.web.json --composite false',
])

function safeExecFile(command, args, fallback = '') {
  try {
    return execFileSync(command, args, {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return fallback
  }
}

export function readProcessLimits() {
  const launchctl = safeExecFile('launchctl', ['limit', 'maxproc'])
  const shellLimit = safeExecFile('/bin/zsh', ['-lc', 'ulimit -u'])

  return {
    launchctl,
    shellLimit,
  }
}

export function readProcesses() {
  const output = safeExecFile('ps', ['-axo', 'pid=,ppid=,stat=,etime=,command='])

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

export function isSelfProcess(processInfo) {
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

export function classifyProcess(processInfo) {
  const command = processInfo.command

  if (command.includes('/Applications/WebStorm.app/Contents/plugins/tailwindcss/server/bin/tailwindcss-language-server')) {
    return 'webstorm-tailwind'
  }

  if (command.includes('/Applications/WebStorm.app/Contents/plugins/tailwindcss/server/bin/oxide-helper.js')) {
    return 'webstorm-tailwind-worker'
  }

  if (command.includes('/Applications/WebStorm.app/Contents/plugins/javascript-plugin/jsLanguageServicesImpl/js-language-service.js')) {
    return 'webstorm-js-service'
  }

  if (command.includes('typingsInstaller.js')) {
    return 'typescript-typings'
  }

  if (
    command.includes(ROOT_DIR)
    || command.includes('electron-vite')
    || command.includes('/vite/bin/')
    || command.includes('/esbuild/bin/')
  ) {
    return 'repo-dev'
  }

  return null
}

export function formatProcess(processInfo) {
  return `${processInfo.pid.toString().padStart(6)}  ${processInfo.elapsed.padStart(8)}  ${processInfo.command}`
}
