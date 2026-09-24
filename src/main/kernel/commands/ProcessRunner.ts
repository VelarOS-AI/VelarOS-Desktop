import { spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'

import { currentPlatform } from '@velaros-ai/core/platform'
import { appendOutput, createOutputBuffer } from '../../platform/domain/rules/CommandsRules'
import { type CommandOutputBuffer } from '../../platform/domain/rules/CommandsRules'
import { type CommandOutputLogApi } from '../../platform/application/state/CommandOutputLog'
import { commandOutputStore } from '../../platform/bootstrap/assembly/SharedResources'
import {
  buildCommandSandboxSpawnSpec,
  type CommandSandboxSpawnSpecResult,
  type CommandSandboxSpec,
  FailClosedCommandSandboxSpec,
} from '@main/kernel/commands/CommandSandbox'
import { isPresent, Log, truncate } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  CommandSpec,
  SystemProcessConfinementEvidence,
  SystemCommandOutputCapture,
  SystemShellDescriptor,
} from '@velaros-ai/system'
import {
  buildSystemNativeCommandSpec,
  buildSystemOwnedProcessSpec,
  createSystemOutputDecoder as createCommandOutputDecoder,
  manageSystemProcess,
  resolveSystemShellReady,
  terminateSystemProcessTree,
  waitForSystemProcessSpawn,
  type SystemProcessOwnership,
} from '@velaros-ai/system/execution'

/** 旧执行器借用的 shell 准备端口，用于宿主替换启动规格。 */
export type CommandShellResolver = (
  command: string,
  shellPath?: string,
  env?: NodeJS.ProcessEnv
) => Promise<CommandSpec & { env: NodeJS.ProcessEnv; shell: SystemShellDescriptor }>

interface CommandOutputBuffers {
  stdout: CommandOutputBuffer
  stderr: CommandOutputBuffer
}

interface BaseCommandProcessOptions {
  command: string
  cwd: string
  env: NodeJS.ProcessEnv
  shellPath?: string
  nativeCommand?: { file: string; args: string[]; env?: Record<string, string> }
  maxOutputChars?: number
  startedAt?: number
  /**
   * 必填：本次执行的沙箱档位由调用方显式声明。
   *
   * 这里不给默认值，是为了让「忘记声明」在编译期就炸，而不是悄悄退化成裸进程；
   * 真要放宽（system 空间那种全放开）也必须写在调用点上，连同理由一起可审计。
   */
  sandbox: CommandSandboxSpec
}

interface CommandForegroundRunOptions extends BaseCommandProcessOptions {
  /** 提供时以 UTF-8 写入标准输入并发送 EOF；空串也会建立并关闭管道。 */
  stdin?: string
  timeoutMs: number
  outputLogPrefix: string
  outputLogDir?: string
  abortSignal?: AbortSignal
  onShellReady?: (shell: SystemShellDescriptor) => void
  onOutput?: (event: { stream: 'stdout' | 'stderr'; chunk: string }) => void
}

interface CommandBackgroundLaunchOptions extends BaseCommandProcessOptions {
  logPath: string
  abortSignal?: AbortSignal
  onCompletion?: (result: CommandProcessRunResult) => void | Promise<void>
}

interface CommandProcessRunResult {
  exitCode: Nullable<number>
  signal: Nullable<string>
  stdout: string
  stderr: string
  logPath: Nullable<string>
  durationMs: number
  timedOut: boolean
  aborted: boolean
  truncated: boolean
  success: boolean
  spawnError: Nullable<Error>
  confinement: SystemProcessConfinementEvidence
  cleanupIncomplete?: boolean
  shell?: SystemShellDescriptor
  ownership?: SystemProcessOwnership
  capture?: SystemCommandOutputCapture
}

interface CommandBackgroundLaunchResult extends CommandProcessRunResult {
  pid: Nullable<number>
}

/** 旧 Mod 执行协议的进程接缝；调用方保留路径、流水和后台任务登记。 */
export interface CommandProcessRunnerApi {
  runForeground(options: CommandForegroundRunOptions): Promise<CommandProcessRunResult>
  launchBackground(options: CommandBackgroundLaunchOptions): Promise<CommandBackgroundLaunchResult>
}

/**
 * 命令进程执行核心。
 *
 * workspace/system 命令执行器共享这里的进程启动、输出缓冲、完整日志、超时和后台 pid 解析。
 * 调用方仍保留各自的路径策略、journal scope、验证摘要和返回类型组装。
 */
class CommandProcessRunner implements CommandProcessRunnerApi {
  constructor(private readonly shellResolver?: CommandShellResolver) {}

  public async runForeground(
    options: CommandForegroundRunOptions
  ): Promise<CommandProcessRunResult> {
    const startedAt = options.startedAt ?? Date.now()
    options.abortSignal?.throwIfAborted()
    const shellSpec = await this.resolveShell(
      options.command,
      options.shellPath || undefined,
      options.env
    )
    options.abortSignal?.throwIfAborted()
    try {
      options.onShellReady?.(shellSpec.shell)
    } catch (error) {
      Log.tag('CommandProcessRunner').warn('shell observer failed', error)
    }
    options.abortSignal?.throwIfAborted()
    const commandSpec: CommandSpec & { env: NodeJS.ProcessEnv } = options.nativeCommand
      ? buildSystemNativeCommandSpec(options.nativeCommand, {
          ...shellSpec.shell,
          env: shellSpec.env,
        })
      : shellSpec
    const spawnSpec = this.resolveSpawnSpec(commandSpec, options)
    const ownedSpec = buildSystemOwnedProcessSpec(spawnSpec.spec, { env: commandSpec.env })
    const outputLog = commandOutputStore.open({
      prefix: options.outputLogPrefix,
      directory: options.outputLogDir,
    })
    const buffers = this.createOutputBuffers(options.maxOutputChars)
    let child: ChildProcessByStdio<Nullable<Writable>, Readable, Readable>
    try {
      const spawnOptions = {
        cwd: options.cwd,
        env: commandSpec.env,
        detached: currentPlatform.shouldUseDetachedProcessGroup(),
        windowsHide: true,
        windowsVerbatimArguments:
          ownedSpec.ownership.backend === 'process-tree' && commandSpec.windowsVerbatimArguments,
      }
      child = isPresent(options.stdin)
        ? spawn(ownedSpec.spec.file, ownedSpec.spec.args, {
            ...spawnOptions,
            stdio: ['pipe', 'pipe', 'pipe'],
          })
        : spawn(ownedSpec.spec.file, ownedSpec.spec.args, {
            ...spawnOptions,
            stdio: ['ignore', 'pipe', 'pipe'],
          })
    } catch (error) {
      await outputLog.close()
      throw error
    }
    const owned = manageSystemProcess(child, {
      timeoutMs: options.timeoutMs,
      abortSignal: options.abortSignal,
      terminate: (signal) => terminateSystemProcessTree(child.pid ?? 0, signal),
    })
    const capture = this.captureOutput(child, buffers, outputLog, options.onOutput)
    if (child.stdin) {
      // 接收方可以正常提前退出；写入前监听 EPIPE 等错误，进程完成状态仍由 owned 统一收敛。
      child.stdin.on('error', (error: NodeJS.ErrnoException) => {
        Log.tag('CommandProcessRunner').debug('前台命令标准输入管道已关闭', {
          code: error.code,
          message: error.message,
        })
      })
      child.stdin.end(options.stdin, 'utf8')
    }
    const result = await owned.completion
    capture.finish()
    const logPath = await outputLog.close()
    const outputCapture = outputLog.capture(capture.decodeErrors())
    if (result.cleanupIncomplete) {
      outputCapture.status = 'failed'
      outputCapture.error = 'Process output drain did not complete before its deadline'
    }
    return {
      ...result,
      stdout: buffers.stdout.text,
      stderr: buffers.stderr.text,
      logPath,
      durationMs: Date.now() - startedAt,
      truncated: this.hasTruncatedOutput(buffers) || outputCapture.status !== 'complete',
      capture: outputCapture,
      success:
        !result.timedOut &&
        !result.aborted &&
        !result.cleanupIncomplete &&
        !result.spawnError &&
        result.exitCode === 0,
      confinement: spawnSpec.evidence,
      ownership: ownedSpec.ownership,
      shell: shellSpec.shell,
    }
  }

  public async launchBackground(
    options: CommandBackgroundLaunchOptions
  ): Promise<CommandBackgroundLaunchResult> {
    const startedAt = options.startedAt ?? Date.now()
    options.abortSignal?.throwIfAborted()
    const shellSpec = await this.resolveShell(
      options.command,
      options.shellPath || undefined,
      options.env
    )
    options.abortSignal?.throwIfAborted()
    const commandSpec: CommandSpec & { env: NodeJS.ProcessEnv } = options.nativeCommand
      ? buildSystemNativeCommandSpec(options.nativeCommand, {
          ...shellSpec.shell,
          env: shellSpec.env,
        })
      : shellSpec
    const spawnSpec = this.resolveSpawnSpec(commandSpec, options)
    const buffers = this.createOutputBuffers(options.maxOutputChars)
    const ownedSpec = buildSystemOwnedProcessSpec(spawnSpec.spec, { env: commandSpec.env })
    const outputLog = commandOutputStore.open({ prefix: 'background', path: options.logPath })
    let child: ChildProcessByStdio<null, Readable, Readable>
    try {
      child = spawn(ownedSpec.spec.file, ownedSpec.spec.args, {
        cwd: options.cwd,
        env: commandSpec.env,
        detached: currentPlatform.shouldUseDetachedProcessGroup(),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        windowsVerbatimArguments:
          ownedSpec.ownership.backend === 'process-tree' && commandSpec.windowsVerbatimArguments,
      })
    } catch (error) {
      await outputLog.close()
      throw error
    }
    const owned = manageSystemProcess(child, {
      abortSignal: options.abortSignal,
      terminate: (signal) => terminateSystemProcessTree(child.pid ?? 0, signal),
    })
    const capture = this.captureOutput(child, buffers, outputLog)
    void owned.completion
      .then(async (result) => {
        capture.finish()
        const logPath = await outputLog.close()
        const outputCapture = outputLog.capture(capture.decodeErrors())
        if (result.cleanupIncomplete) {
          outputCapture.status = 'failed'
          outputCapture.error =
            'Process cleanup or output drain could not be confirmed before the deadline'
        }
        await options.onCompletion?.({
          ...result,
          stdout: buffers.stdout.text,
          stderr: buffers.stderr.text,
          logPath,
          durationMs: Date.now() - startedAt,
          truncated: this.hasTruncatedOutput(buffers) || outputCapture.status !== 'complete',
          capture: outputCapture,
          success:
            result.exitCode === 0 &&
            !result.spawnError &&
            !result.aborted &&
            !result.timedOut &&
            !result.cleanupIncomplete,
          confinement: spawnSpec.evidence,
          ownership: ownedSpec.ownership,
          shell: shellSpec.shell,
        })
      })
      .catch((error) =>
        Log.tag('CommandProcessRunner').warn('background output finalization failed', error)
      )
    try {
      await waitForSystemProcessSpawn(child)
      options.abortSignal?.throwIfAborted()
    } catch (error) {
      await owned.stop('SIGKILL')
      const result = await owned.completion
      capture.finish()
      const logPath = await outputLog.close()
      return {
        ...result,
        spawnError: error instanceof Error ? error : AppError.from(error),
        stdout: buffers.stdout.text,
        stderr: buffers.stderr.text,
        logPath,
        durationMs: Date.now() - startedAt,
        truncated: this.hasTruncatedOutput(buffers),
        capture: outputLog.capture(capture.decodeErrors()),
        success: false,
        pid: null,
        confinement: spawnSpec.evidence,
        ownership: ownedSpec.ownership,
        shell: shellSpec.shell,
      }
    }
    const result = owned.result
    return {
      exitCode: result?.exitCode ?? null,
      signal: result?.signal ?? null,
      stdout: buffers.stdout.text,
      stderr: buffers.stderr.text,
      logPath: outputLog.path,
      durationMs: Date.now() - startedAt,
      timedOut: result?.timedOut ?? false,
      aborted: result?.aborted ?? false,
      cleanupIncomplete: result?.cleanupIncomplete ?? false,
      truncated: this.hasTruncatedOutput(buffers),
      capture: outputLog.capture(capture.decodeErrors()),
      success:
        !result?.spawnError &&
        !result?.aborted &&
        !result?.cleanupIncomplete &&
        (!result || result.exitCode === 0),
      spawnError: result?.spawnError ?? null,
      pid: child.pid ?? null,
      confinement: spawnSpec.evidence,
      ownership: ownedSpec.ownership,
      shell: shellSpec.shell,
    }
  }

  private async resolveShell(
    command: string,
    shellPath?: string,
    env = process.env
  ): ReturnType<CommandShellResolver> {
    if (this.shellResolver) return this.shellResolver(command, shellPath, env)
    const shell = await resolveSystemShellReady({ shellPath, env })
    return { ...currentPlatform.getShellCommandSpec(command, shell), env: shell.env, shell }
  }

  private captureOutput(
    child: ChildProcessByStdio<Nullable<Writable>, Readable, Readable>,
    buffers: CommandOutputBuffers,
    outputLog: CommandOutputLogApi,
    onOutput?: (event: { stream: 'stdout' | 'stderr'; chunk: string }) => void
  ) {
    const decoders = { stdout: createCommandOutputDecoder(), stderr: createCommandOutputDecoder() }
    let finished = false
    const append = (stream: 'stdout' | 'stderr', text: string): void => {
      if (!text) return
      appendOutput(buffers[stream], text)
      outputLog.append(text)
      try {
        onOutput?.({ stream, chunk: text })
      } catch (error) {
        Log.tag('CommandProcessRunner').warn('command output observer failed', error)
      }
    }
    for (const stream of ['stdout', 'stderr'] as const) {
      child[stream].on('data', (chunk: Buffer) => {
        if (!finished) append(stream, decoders[stream].write(chunk))
      })
    }
    return {
      finish: (): void => {
        if (finished) return
        finished = true
        for (const stream of ['stdout', 'stderr'] as const) append(stream, decoders[stream].end())
      },
      decodeErrors: (): number => decoders.stdout.decodeErrors + decoders.stderr.decodeErrors,
    }
  }

  /**
   * 解析本次执行的沙箱档位。
   *
   * 两层 fail-closed：类型层要求调用方显式声明；万一从非 TypeScript 路径进来缺了声明，
   * 运行期兜底成最严档而不是裸进程。裸进程只可能来自调用方显式的 mode: 'off'，
   * 这种情况必须留下一条可审计的告警——没有沙箱可以是产品选择，但不能是无声的。
   */
  private resolveSpawnSpec(
    shellSpec: CommandSpec,
    options: BaseCommandProcessOptions
  ): CommandSandboxSpawnSpecResult {
    const spawnSpec = buildCommandSandboxSpawnSpec(
      shellSpec,
      options.sandbox ?? FailClosedCommandSandboxSpec
    )
    if (spawnSpec.evidence.enforcement === 'none') {
      Log.tag('CommandProcessRunner').warn('command runs without process confinement', {
        command: truncate(options.command, 120),
        cwd: options.cwd,
        mode: spawnSpec.evidence.mode,
        reason: spawnSpec.evidence.reason,
      })
    }
    return spawnSpec
  }

  private createOutputBuffers(maxOutputChars?: number): CommandOutputBuffers {
    return {
      stdout: createOutputBuffer(maxOutputChars),
      stderr: createOutputBuffer(maxOutputChars),
    }
  }

  private hasTruncatedOutput(outputBuffers: CommandOutputBuffers): boolean {
    return outputBuffers.stdout.truncated || outputBuffers.stderr.truncated
  }
}

export { CommandProcessRunner }
