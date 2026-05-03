import { createWriteStream, type WriteStream } from 'fs'
import { rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { AppError } from '@shared/error'
import { containsTokenSequence, tokenizeShellCommand } from '@shared/utils/CommandParsingHelper'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

const DEFAULT_COMMAND_TIMEOUT_MS = 60_000
const DEFAULT_COMMAND_OUTPUT_CHARS = 8_000
const MAX_COMMAND_OUTPUT_CHARS = 50_000
const FORCE_KILL_DELAY_MS = 1_000

interface WorkspaceCommandBuffer {
  text: string
  truncated: boolean
  maxChars: number
}

interface WorkspaceShellSpec {
  file: string
  args: string[]
}

interface WorkspaceCommandOutputLog {
  path: string
  stream: WriteStream
  failed: boolean
}

const BACKGROUND_PID_MARKER = '__VELA_BG_PID__='

class WorkspaceCommandHelper {
  getDefaultTimeoutMs(): number {
    return DEFAULT_COMMAND_TIMEOUT_MS
  }

  getForceKillDelayMs(): number {
    return FORCE_KILL_DELAY_MS
  }

  createOutputBuffer(maxOutputChars?: number): WorkspaceCommandBuffer {
    return {
      text: '',
      truncated: false,
      maxChars: this.normalizeMaxOutputChars(maxOutputChars),
    }
  }

  validateCommand(command: string, allowDangerous: boolean = false): string {
    const trimmed = command.trim()
    if (!trimmed) {
      throw new AppError('VALIDATION', '命令不能为空')
    }

    if (!allowDangerous && this.isDangerousCommand(trimmed)) {
      throw new AppError('PERMISSION', `命令被安全策略拒绝：${trimmed}`)
    }

    return trimmed
  }

  normalizeTimeoutMs(timeoutMs?: number): number {
    if (!timeoutMs) return DEFAULT_COMMAND_TIMEOUT_MS
    return Math.max(1_000, Math.min(timeoutMs, 10 * 60 * 1_000))
  }

  normalizeMaxOutputChars(maxOutputChars?: number): number {
    if (!maxOutputChars) return DEFAULT_COMMAND_OUTPUT_CHARS
    return Math.max(1, Math.min(maxOutputChars, MAX_COMMAND_OUTPUT_CHARS))
  }

  appendOutput(buffer: WorkspaceCommandBuffer, chunk: string): void {
    const nextText = `${buffer.text}${chunk}`
    if (nextText.length > buffer.maxChars) {
      buffer.text = nextText.slice(-buffer.maxChars)
      buffer.truncated = true
      return
    }

    buffer.text = nextText
  }

  createOutputLog(prefix: string): WorkspaceCommandOutputLog {
    const logPath = join(
      tmpdir(),
      `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`
    )
    const stream = createWriteStream(logPath, { flags: 'a' })
    const outputLog: WorkspaceCommandOutputLog = {
      path: logPath,
      stream,
      failed: false,
    }

    stream.on('error', () => {
      outputLog.failed = true
    })

    return outputLog
  }

  appendOutputLog(outputLog: WorkspaceCommandOutputLog, chunk: string): void {
    if (outputLog.failed || !chunk) {
      return
    }

    outputLog.stream.write(chunk)
  }

  async closeOutputLog(outputLog: WorkspaceCommandOutputLog, keep: boolean): Promise<string | null> {
    await new Promise<void>((resolve) => {
      outputLog.stream.end(() => resolve())
    })

    if (keep && !outputLog.failed) {
      return outputLog.path
    }

    await rm(outputLog.path, { force: true }).catch(() => undefined)
    return null
  }

  getShellSpec(command: string, shellPath?: string): WorkspaceShellSpec {
    return platformCompatibility.getShellCommandSpec(command, { shellPath, env: process.env })
  }

  shouldDetachForegroundProcess(): boolean {
    return platformCompatibility.shouldUseDetachedProcessGroup()
  }

  terminateForegroundProcess(pid: number | undefined, signal: NodeJS.Signals = 'SIGTERM'): void {
    if (!pid) {
      return
    }

    const killPid = platformCompatibility.getProcessKillPid(pid)
    try {
      process.kill(killPid, signal)
      return
    } catch {
      // Fall back to the shell process if the process group is already gone.
    }

    if (killPid === pid) {
      return
    }

    try {
      process.kill(pid, signal)
    } catch {
      // Process may have exited between timeout scheduling and delivery.
    }
  }

  createBackgroundLaunchCommand(command: string, shellPath: string, logPath: string): string | null {
    return platformCompatibility.getBackgroundShellLaunchCommand({
      command,
      shellPath,
      logPath,
      pidMarker: BACKGROUND_PID_MARKER,
    })
  }

  extractBackgroundPid(output: string): number | null {
    const markerLine = output
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.startsWith(BACKGROUND_PID_MARKER))

    if (!markerLine) {
      return null
    }

    const pid = Number(markerLine.slice(BACKGROUND_PID_MARKER.length))
    return Number.isInteger(pid) && pid > 0 ? pid : null
  }

  stripBackgroundPidMarker(output: string): string {
    return output
      .split('\n')
      .filter((line) => !line.trim().startsWith(BACKGROUND_PID_MARKER))
      .join('\n')
      .trim()
  }

  buildTerminateCommand(pid: number, force = false): string | null {
    return platformCompatibility.getTerminateCommand(pid, force)
  }

  buildFallbackTerminateCommand(command: string): string | null {
    return platformCompatibility.getFallbackTerminateCommand(command)
  }

  private isDangerousCommand(command: string): boolean {
    const normalizedTokens = tokenizeShellCommand(command).map((token) => token.toLowerCase())
    if (!normalizedTokens.length) {
      return false
    }

    if (normalizedTokens.includes('sudo')) {
      return true
    }

    if (
      normalizedTokens.includes('shutdown') ||
      normalizedTokens.includes('reboot') ||
      normalizedTokens.includes('halt') ||
      normalizedTokens.includes('poweroff') ||
      normalizedTokens.includes('mkfs')
    ) {
      return true
    }

    if (
      normalizedTokens.includes('rm') &&
      normalizedTokens.some((token) => token === '-rf' || token === '-fr') &&
      normalizedTokens.includes('/')
    ) {
      return true
    }

    if (normalizedTokens[0] === 'dd' && normalizedTokens.some((token) => token.startsWith('if='))) {
      return true
    }

    if (containsTokenSequence(normalizedTokens, ['diskutil', 'erase'])) {
      return true
    }

    if (normalizedTokens[0] === 'diskutil' && (normalizedTokens[1]?.startsWith('erase') ?? false)) {
      return true
    }

    return false
  }
}

export { WorkspaceCommandHelper }
