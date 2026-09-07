import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import { analyzeCommandExecution } from '@velaros-ai/project'
import { shouldReapForegroundProcessGroupAfterExit } from '@velaros-ai/system'
import { currentSystemPlatform as platformCompatibility } from '@velaros-ai/system'
import {
  createSystemOutputDecoder as createCommandOutputDecoder,
  resolveSystemShellReady,
  terminateSystemProcessTree,
} from '@velaros-ai/system/execution'
import type {
  SystemCommandOutputCapture,
  SystemShellDescriptor,
} from '@velaros-ai/system/contracts'
import type { CommandSpec } from '@velaros-ai/system'

import { CommandOutputLog, type CommandOutputLogOptions } from './CommandOutputLog'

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
  totalChars: number
}

/** 平台兼容层返回的 shell 执行规格。 */
interface WorkspaceShellSpec extends CommandSpec {
  env: NodeJS.ProcessEnv
  shell: SystemShellDescriptor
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
      totalChars: 0,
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

    if (!allowDangerous && analyzeCommandExecution(trimmed).isDangerous) {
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
    buffer.totalChars += chunk.length
    const nextText = `${buffer.text}${chunk}`
    if (nextText.length > buffer.maxChars) {
      let start = nextText.length - buffer.maxChars
      const firstCodeUnit = nextText.charCodeAt(start)
      const previousCodeUnit = nextText.charCodeAt(start - 1)
      // 截断点落在代理对中间时跳过整个字符，同时保持输出长度上界。
      if (
        firstCodeUnit >= 0xdc00 &&
        firstCodeUnit <= 0xdfff &&
        previousCodeUnit >= 0xd800 &&
        previousCodeUnit <= 0xdbff
      ) {
        start += 1
      }
      buffer.text = nextText.slice(start)
      buffer.truncated = true
      return
    }

    buffer.text = nextText
  }

  /** 创建有容量上限的命令日志，供完成后取回输出。 */
  public createOutputLog(
    prefix: string,
    baseDir?: string,
    options?: CommandOutputLogOptions
  ): CommandOutputLog {
    return new CommandOutputLog(prefix, baseDir, options)
  }

  /** 有限队列保护主进程内存，背压由日志写入器处理。 */
  public appendOutputLog(outputLog: CommandOutputLog, text: string): void {
    outputLog.append(text)
  }

  /** 日志由保留期策略管理，短输出也保留可供命令流水取回的产物。 */
  public closeOutputLog(outputLog: CommandOutputLog, _keep: boolean): Promise<Nullable<string>> {
    return outputLog.close()
  }

  public getOutputCapture(
    outputLog: CommandOutputLog,
    decodeErrors = 0
  ): SystemCommandOutputCapture {
    return outputLog.capture(decodeErrors)
  }

  public createOutputDecoder(): ReturnType<typeof createCommandOutputDecoder> {
    return createCommandOutputDecoder()
  }

  /** 获取当前平台应该如何调用 shell 执行这条命令。 */
  public async getShellSpec(
    command: string,
    shellPath?: string,
    env: NodeJS.ProcessEnv = process.env
  ): Promise<WorkspaceShellSpec> {
    const shell = await resolveSystemShellReady({ shellPath, env })
    return {
      ...platformCompatibility.getShellCommandSpec(command, shell),
      env: shell.env,
      shell,
    }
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
  public async terminateForegroundProcess(
    pid: number | undefined,
    signal: NodeJS.Signals = 'SIGTERM'
  ): Promise<boolean> {
    return terminateSystemProcessTree(pid ?? 0, signal)
  }

  public async reapForegroundProcessGroupAfterExit(
    pid: number | undefined,
    command: string
  ): Promise<void> {
    if (!pid) return
    if (!this.shouldDetachForegroundProcess()) return
    if (!shouldReapForegroundProcessGroupAfterExit(command)) return

    // The shell is already closed here. Only its detached process group can
    // still own descendants; falling back to the now-dead pid risks signalling
    // an unrelated process if the pid gets reused.
    const groupPid = platformCompatibility.getProcessKillPid(pid)
    if (groupPid === pid) return
    if (!this.trySignalExitedProcessGroup(groupPid, pid, 'SIGTERM')) return

    const timers = new TimerScope({ name: 'CommandHelper.reapForegroundProcessGroupAfterExit' })
    timers.after(
      this.getForceKillDelayMs(),
      () => {
        this.trySignalExitedProcessGroup(groupPid, pid, 'SIGKILL')
        timers.dispose()
      },
      {
        label: 'force-kill',
        unref: true,
      }
    )
  }

  private trySignalExitedProcessGroup(
    groupPid: number,
    sourcePid: number,
    signal: NodeJS.Signals
  ): boolean {
    try {
      process.kill(groupPid, signal)
      return true
    } catch (error) {
      if (!platformCompatibility.isProcessMissingError(error)) {
        log.debug('回收已退出命令的残留进程组失败', {
          sourcePid,
          groupPid,
          signal,
          error,
        })
      }
      return false
    }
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
}

export { CommandHelper }
