import { createWriteStream, type WriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { AppError } from '@velaros/core/error'
import {
  shouldReapForegroundProcessGroupAfterExit,
} from '@velaros/core/utils/CommandExecutionPolicy'
import {
  containsTokenSequence,
  tokenizeShellCommand,
} from '@velaros/core/utils/CommandParsingHelper'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import { TimerScope } from '@velaros/core/utils/TimerScope'

const DEFAULT_COMMAND_TIMEOUT_MS = 60_000
const DEFAULT_COMMAND_OUTPUT_CHARS = 20_000
const MAX_COMMAND_OUTPUT_CHARS = 50_000
const FORCE_KILL_DELAY_MS = 1_000
const log = Log.tag('WorkspaceCommandHelper')

/** 前台命令返回给模型的滚动输出缓冲。 */
interface WorkspaceCommandBuffer {
  text: string
  truncated: boolean
  maxChars: number
}

/** 平台兼容层返回的 shell 执行规格。 */
interface WorkspaceShellSpec {
  file: string
  args: string[]
}

/** 完整命令输出日志；短缓冲截断时才会保留这个文件路径。 */
interface WorkspaceCommandOutputLog {
  path: string
  stream: WriteStream
  failed: boolean
}

// 后台启动包装命令会把真实 pid 用这行标记写到 stdout，便于解析。
const BACKGROUND_PID_MARKER = '__VELA_BG_PID__='

/**
 * 工作区命令辅助器。
 *
 * 这里放命令安全校验、超时/输出限制、shell 规格、后台 pid 解析和进程终止命令生成。
 * 真正 spawn 命令的是 CommandRunner。
 */
class CommandHelper {
  /** 默认前台命令超时时间。 */
  public getDefaultTimeoutMs(): number {
    return DEFAULT_COMMAND_TIMEOUT_MS
  }

  /** SIGTERM 后等待多久再强杀。 */
  public getForceKillDelayMs(): number {
    return FORCE_KILL_DELAY_MS
  }

  /** 创建一个只保留末尾内容的输出缓冲。 */
  public createOutputBuffer(maxOutputChars?: number): WorkspaceCommandBuffer {
    return {
      text: '',
      truncated: false,
      maxChars: this.normalizeMaxOutputChars(maxOutputChars),
    }
  }

  /**
   * 校验命令文本。
   *
   * 空命令直接拒绝；危险命令默认拒绝，除非调用方明确传入 allowDangerous。
   */
  public validateCommand(command: string, allowDangerous = false): string {
    const trimmed = command.trim()
    if (!trimmed) {
      throw new AppError('VALIDATION', '命令不能为空')
    }

    if (!allowDangerous && this.isDangerousCommand(trimmed)) {
      throw new AppError('PERMISSION', `命令被安全策略拒绝：${trimmed}`)
    }

    return trimmed
  }

  /** 把超时时间限制在 1 秒到 10 分钟之间。 */
  public normalizeTimeoutMs(timeoutMs?: number): number {
    if (!timeoutMs) return DEFAULT_COMMAND_TIMEOUT_MS
    return Math.max(1_000, Math.min(timeoutMs, 10 * 60 * 1_000))
  }

  /** 把返回输出大小限制在可控范围内。 */
  public normalizeMaxOutputChars(maxOutputChars?: number): number {
    if (!maxOutputChars) return DEFAULT_COMMAND_OUTPUT_CHARS
    return Math.max(1, Math.min(maxOutputChars, MAX_COMMAND_OUTPUT_CHARS))
  }

  /**
   * 追加输出到滚动缓冲。
   *
   * 超过 maxChars 时保留末尾内容，因为错误信息通常出现在输出末尾。
   */
  public appendOutput(buffer: WorkspaceCommandBuffer, chunk: string): void {
    const nextText = `${buffer.text}${chunk}`
    if (nextText.length > buffer.maxChars) {
      buffer.text = nextText.slice(-buffer.maxChars)
      buffer.truncated = true
      return
    }

    buffer.text = nextText
  }

  /** 创建完整输出日志，只有返回内容被截断时才会保留下来。 */
  public createOutputLog(prefix: string, baseDir?: string): WorkspaceCommandOutputLog {
    const dir = baseDir ?? tmpdir()
    const logPath = join(
      dir,
      `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`
    )
    const stream = createWriteStream(logPath, { flags: 'a' })
    const outputLog: WorkspaceCommandOutputLog = {
      path: logPath,
      stream,
      failed: false,
    }

    // 日志写入失败不影响命令本身，最终 close 时会丢弃这个日志路径。
    stream.on('error', () => {
      outputLog.failed = true
    })

    return outputLog
  }

  /** 把 stdout/stderr 原样追加到完整日志。 */
  public appendOutputLog(outputLog: WorkspaceCommandOutputLog, chunk: string): void {
    if (outputLog.failed || !chunk) return

    outputLog.stream.write(chunk)
  }

  /**
   * 关闭输出日志。
   *
   * keep=false 或日志写失败时会删除临时文件，避免无用日志堆积在系统临时目录。
   */
  public async closeOutputLog(
    outputLog: WorkspaceCommandOutputLog,
    keep: boolean
  ): Promise<Nullable<string>> {
    await new Promise<void>((resolve) => {
      outputLog.stream.end(() => resolve())
    })

    if (keep && !outputLog.failed) return outputLog.path

    await rm(outputLog.path, { force: true }).catch(() => undefined)
    return null
  }

  /** 获取当前平台应该如何调用 shell 执行这条命令。 */
  public getShellSpec(command: string, shellPath?: string): WorkspaceShellSpec {
    return platformCompatibility.getShellCommandSpec(command, { shellPath, env: process.env })
  }

  /** 前台命令是否应以独立进程组启动，方便超时时整体终止。 */
  public shouldDetachForegroundProcess(): boolean {
    return platformCompatibility.shouldUseDetachedProcessGroup()
  }

  /**
   * 终止前台进程。
   *
   * 在支持进程组的平台先杀进程组；如果进程组不存在，再回退到 shell 进程本身。
   */
  public terminateForegroundProcess(pid: number | undefined, signal: NodeJS.Signals = 'SIGTERM'): void {
    if (!pid) return

    const killPid = platformCompatibility.getProcessKillPid(pid)
    try {
      process.kill(killPid, signal)
      return
    } catch (error) {
      log.debug('终止前台进程组失败，回退到进程 pid', {
        pid,
        killPid,
        signal,
        error,
      })
      // Fall back to the shell process if the process group is already gone.
    }

    if (killPid === pid) return

    try {
      process.kill(pid, signal)
    } catch (error) {
      log.debug('按 pid 终止前台进程失败', { pid, signal, error })
      // Process may have exited between timeout scheduling and delivery.
    }
  }

  public reapForegroundProcessGroupAfterExit(
    pid: number | undefined,
    command: string
  ): void {
    if (!pid) return
    if (!this.shouldDetachForegroundProcess()) return
    if (!shouldReapForegroundProcessGroupAfterExit(command)) return

    this.terminateForegroundProcess(pid, 'SIGTERM')
    const timers = new TimerScope({ name: 'CommandHelper.reapForegroundProcessGroupAfterExit' })
    timers.after(this.getForceKillDelayMs(), () => {
      this.terminateForegroundProcess(pid, 'SIGKILL')
      timers.dispose()
    }, {
      label: 'force-kill',
      unref: true,
    })
  }

  /** 生成后台启动包装命令。 */
  public createBackgroundLaunchCommand(
    command: string,
    shellPath: string,
    logPath: string
  ): Nullable<string> {
    return platformCompatibility.getBackgroundShellLaunchCommand({
      command,
      shellPath,
      logPath,
      pidMarker: BACKGROUND_PID_MARKER,
    })
  }

  /** 从后台启动器 stdout 中解析真实后台进程 pid。 */
  public extractBackgroundPid(output: string): Nullable<number> {
    const markerLine = output
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.startsWith(BACKGROUND_PID_MARKER))

    if (!markerLine) return null

    const pid = Number(markerLine.slice(BACKGROUND_PID_MARKER.length))
    return Number.isInteger(pid) && pid > 0 ? pid : null
  }

  /** 移除 pid 标记行，返回更干净的启动输出。 */
  public stripBackgroundPidMarker(output: string): string {
    return output
      .split('\n')
      .filter((line) => !line.trim().startsWith(BACKGROUND_PID_MARKER))
      .join('\n')
      .trim()
  }

  /** 构造用户可执行的终止命令。 */
  public buildTerminateCommand(pid: number, force = false): Nullable<string> {
    return platformCompatibility.getTerminateCommand(pid, force)
  }

  /** 当 pid 不可用时，根据原始命令生成兜底终止建议。 */
  public buildFallbackTerminateCommand(command: string): Nullable<string> {
    return platformCompatibility.getFallbackTerminateCommand(command)
  }

  /**
   * 判断命令是否危险。
   *
   * 这里用 token 级判断覆盖 sudo、关机、格式化、根目录 rm -rf、diskutil erase 等高风险操作。
   */
  private isDangerousCommand(command: string): boolean {
    const normalizedTokens = tokenizeShellCommand(command).map((token) => token.toLowerCase())
    if (normalizedTokens.isEmpty) return false

    if (normalizedTokens.includes('sudo')) return true

    if (
      normalizedTokens.includes('shutdown') ||
      normalizedTokens.includes('reboot') ||
      normalizedTokens.includes('halt') ||
      normalizedTokens.includes('poweroff') ||
      normalizedTokens.includes('mkfs')
    ) return true

    if (
      normalizedTokens.includes('rm') &&
      normalizedTokens.some((token) => token === '-rf' || token === '-fr') &&
      normalizedTokens.includes('/')
    ) return true

    if (normalizedTokens[0] === 'dd' && normalizedTokens.some((token) => token.startsWith('if='))) return true

    if (containsTokenSequence(normalizedTokens, ['diskutil', 'erase'])) return true

    if (normalizedTokens[0] === 'diskutil' && (!!normalizedTokens[1]?.startsWith('erase'))) return true

    return false
  }
}

export { CommandHelper, CommandHelper as WorkspaceCommandHelper }
