import { type ChildProcess, spawn } from 'node:child_process'

import { buildCommandSandboxSpawnSpec } from '@main/host/commands/CommandSandbox'
import { isEmpty, isNotNull, Log, optionalWhen } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { KernelPermissionBroker } from '@velaros-ai/kernel/contracts/abi'
import {
  currentSystemPlatform as platformCompatibility,
  SystemPlatformCompatibility,
} from '@velaros-ai/system'

const ExternalModCommandProtocolVersion = 1 as const
const MaximumExternalModCommandInputBytes = 512 * 1024
const MaximumExternalModCommandOutputBytes = 64 * 1024
const ExternalModCommandForceKillDelayMs = 1_000

type ExternalModCommandKind = 'hook' | 'tool'

interface ExternalModCommandPermissionPort {
  readonly broker: KernelPermissionBroker
}

interface ResolvedExternalModCommand {
  readonly modId: string
  readonly contributionId: string
  readonly kind: ExternalModCommandKind
  readonly entryPath: string
  readonly packDirectory: string
  readonly trust: string
  readonly declaredPermissions: ReadonlySet<string>
  readonly requiredPermissions: readonly string[]
  readonly reason: string
  readonly details: Readonly<Record<string, unknown>>
}

interface ExternalModCommandProcessResult {
  readonly stdout: string
  readonly stderr: string
}

type ExternalModProcessTreeTerminationPlan =
  | {
      readonly kind: 'command'
      readonly file: string
      readonly args: readonly string[]
    }
  | {
      readonly kind: 'signal'
      readonly pid: number
      readonly fallbackPid?: number
      readonly signal: NodeJS.Signals
    }

const log = Log.tag('ExternalModCommandRuntime')

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}

function createCommandEnvironment(): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {
    ELECTRON_RUN_AS_NODE: '1',
    VELAROS_MOD_COMMAND_PROTOCOL: String(ExternalModCommandProtocolVersion),
  }
  // 不把宿主 PATH 交给 command 子进程；entry 只能由 storage 边界解析为包内真实路径，
  // 启动器也固定为 process.execPath，不存在 manifest 自定义命令或 PATH 查找。
  for (const key of ['LANG', 'LC_ALL', 'TMPDIR'] as const) {
    const value = process.env[key]
    if (value) environment[key] = value
  }
  return environment
}

function assertExternalModCommandPermissions(command: ResolvedExternalModCommand): void {
  for (const permission of command.requiredPermissions) {
    if (command.declaredPermissions.has(permission)) continue
    throw new AppError(
      'VALIDATION',
      `外部 Mod「${command.modId}」的 ${command.kind}「${command.contributionId}」使用了未在 module.permissions 声明的权限「${permission}」。`
    )
  }
}

async function requestExternalModCommandPermissions(
  command: ResolvedExternalModCommand,
  port: ExternalModCommandPermissionPort
): Promise<void> {
  for (const permission of command.requiredPermissions) {
    const decision = await port.broker.request({
      moduleId: command.modId,
      callerModuleId: command.modId,
      generation: 0,
      permission,
      reason: command.reason,
      details: {
        source: `external-mod-${command.kind}`,
        contributionId: command.contributionId,
        trust: command.trust,
        ...command.details,
      },
    })
    if (decision.status === 'granted') continue
    throw new AppError('PERMISSION', decision.reason)
  }
}

function serializeExternalModCommandPayload(
  payload: unknown,
  kind: ExternalModCommandKind
): string {
  let serialized: string
  try {
    serialized = `${JSON.stringify(payload)}\n`
  } catch (error) {
    throw new AppError('VALIDATION', `外部 Mod ${kind} 输入必须可序列化为 JSON。`, error)
  }
  if (byteLength(serialized) > MaximumExternalModCommandInputBytes) {
    throw new AppError('VALIDATION', `外部 Mod ${kind} 输入超过 512KiB 上限。`)
  }
  return serialized
}

function createSpawnSpec(command: ResolvedExternalModCommand) {
  const unsafe = command.requiredPermissions.includes('process:exec:unsafe')
  const network = command.requiredPermissions.includes('network')
  return buildCommandSandboxSpawnSpec(
    { file: process.execPath, args: [command.entryPath] },
    {
      mode: unsafe ? 'off' : 'read-only',
      network,
    }
  ).spec
}

function buildExternalModProcessTreeTerminationPlan(
  pid: number,
  signal: NodeJS.Signals,
  platform: NodeJS.Platform = process.platform
): ExternalModProcessTreeTerminationPlan {
  const platformTools = new SystemPlatformCompatibility({ platform })
  const command = platformTools.getProcessTreeKillCommandSpec(pid, signal)
  if (command) return { kind: 'command', file: command.file, args: command.args }
  const killPid = platformTools.getProcessKillPid(pid)
  return {
    kind: 'signal',
    pid: killPid,
    fallbackPid: optionalWhen(killPid !== pid, pid),
    signal,
  }
}

/**
 * 复查子进程句柄是否仍指向本进程亲手拉起的那个活进程。
 *
 * Node 会回收自己的子进程并写入 exitCode/signalCode；一旦写入，原 pid 就可能已被
 * 系统回收给不相干的进程。POSIX 上终止的又是整个进程组，误杀面是一整组无关进程，
 * 所以每次发信号前都要重新确认属主，而不是只信最初记下的 pid。
 */
function isOwnedChildStillRunning(child: ChildProcess): boolean {
  if (isNotNull(child.exitCode) || isNotNull(child.signalCode)) return false
  const pid = child.pid
  if (!pid) return false
  try {
    // 信号 0 只做存活探测不投递信号；按单 pid 探测，避免探测动作本身触到进程组。
    process.kill(pid, 0)
    return true
  } catch (error) {
    // 非 ESRCH（例如 EPERM）说明进程还在，只是当前权限签不动，仍按存活处理。
    return !platformCompatibility.isProcessMissingError(error)
  }
}

/**
 * 执行一次终止动作。
 *
 * Windows 走 taskkill /T 子进程：用异步 spawn 且 await 其退出，既保住「杀干净再往下走」
 * 的顺序，又不像 execFileSync 那样把 Electron 主进程冻在原地。
 */
async function executeProcessTreeTermination(
  plan: ExternalModProcessTreeTerminationPlan
): Promise<void> {
  if (plan.kind === 'command') {
    await new Promise<void>((resolveTermination) => {
      const terminator = spawn(plan.file, plan.args, {
        stdio: 'ignore',
        windowsHide: true,
      })
      terminator.once('error', (error: Error) => {
        log.warn('external_mod_command.terminator_spawn_failed', { file: plan.file, error })
        resolveTermination()
      })
      terminator.once('close', () => resolveTermination())
    })
    return
  }
  // 先打进程组，组已经不在时再回退到单 pid：杀错一个进程也远好过杀错一整组。
  const killTargets = plan.fallbackPid ? [plan.pid, plan.fallbackPid] : [plan.pid]
  for (const target of killTargets) {
    try {
      process.kill(target, plan.signal)
      return
    } catch (error) {
      // 按 errno 分流：ESRCH 说明进程本来就没了，属于正常竞态；
      // 其余（EPERM、命令不存在等）是真故障，必须留痕，不能和正常路径共用静默出口。
      if (!platformCompatibility.isProcessMissingError(error)) {
        log.warn('external_mod_command.terminate_failed', {
          pid: target,
          signal: plan.signal,
          error,
        })
      }
    }
  }
}

function terminateProcessTreeWithEscalation(child: ChildProcess): () => void {
  const pid = child.pid
  if (!pid) return () => {}
  if (!isOwnedChildStillRunning(child)) return () => {}
  void executeProcessTreeTermination(buildExternalModProcessTreeTerminationPlan(pid, 'SIGTERM'))
  const timers = new TimerScope({ name: 'ExternalModCommandRuntime.forceKill' })
  timers.after(
    ExternalModCommandForceKillDelayMs,
    () => {
      // SIGTERM 与 SIGKILL 之间进程可能已自然退出并被回收，升级前必须再确认一次属主。
      if (isOwnedChildStillRunning(child)) {
        void executeProcessTreeTermination(
          buildExternalModProcessTreeTerminationPlan(pid, 'SIGKILL')
        )
      }
      timers.dispose()
    },
    { label: 'external-mod-command-force-kill', unref: true }
  )
  return () => timers.dispose()
}

async function runExternalModCommand(
  command: ResolvedExternalModCommand,
  payload: unknown,
  signal: AbortSignal
): Promise<ExternalModCommandProcessResult> {
  if (signal.aborted) throw new AppError('PERMISSION', `外部 Mod ${command.kind} 已中止。`)
  const serialized = serializeExternalModCommandPayload(payload, command.kind)
  const spec = createSpawnSpec(command)
  return new Promise<ExternalModCommandProcessResult>((resolveProcess, rejectProcess) => {
    const child = spawn(spec.file, spec.args, {
      cwd: command.packDirectory,
      detached: process.platform !== 'win32',
      env: createCommandEnvironment(),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    let terminationRequested = false
    let cancelTerminationEscalation = (): void => {}

    // 终止只请求一次：输出超限后每个后续 chunk 都会再次触发，重复调度会覆盖掉前一个
    // 取消句柄，留下取消不掉的强杀定时器——那等于把 pid 复用误杀风险放大 N 倍。
    const requestProcessTreeTermination = (): void => {
      if (terminationRequested) return
      terminationRequested = true
      cancelTerminationEscalation = terminateProcessTreeWithEscalation(child)
    }
    const settleError = (error: Error): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      rejectProcess(error)
    }
    const onAbort = (): void => {
      requestProcessTreeTermination()
      settleError(new AppError('PERMISSION', `外部 Mod ${command.kind} 已超时或被中止。`))
    }
    const appendOutput = (current: string, otherStream: string, chunk: Buffer | string): string => {
      const next = current + String(chunk)
      if (byteLength(next) + byteLength(otherStream) <= MaximumExternalModCommandOutputBytes)
        return next
      requestProcessTreeTermination()
      settleError(new AppError('VALIDATION', `外部 Mod ${command.kind} 输出超过 64KiB 上限。`))
      return current
    }

    signal.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', (chunk: Buffer | string) => {
      stdout = appendOutput(stdout, stderr, chunk)
    })
    child.stderr.on('data', (chunk: Buffer | string) => {
      stderr = appendOutput(stderr, stdout, chunk)
    })
    child.on('error', settleError)
    child.on('close', (exitCode, closeSignal) => {
      cancelTerminationEscalation()
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      if (exitCode !== 0) {
        rejectProcess(
          new AppError(
            'PLATFORM',
            `外部 Mod ${command.kind} 进程失败（exit=${String(exitCode)}, signal=${String(closeSignal)}）：${stderr.trim()}`
          )
        )
        return
      }
      if (!isEmpty(stderr.trim())) {
        log.info('external_mod_command.stderr', {
          modId: command.modId,
          contributionId: command.contributionId,
          kind: command.kind,
        })
      }
      resolveProcess({ stdout, stderr })
    })
    child.stdin.end(serialized)
  })
}

function parseExternalModCommandJsonOutput(
  stdout: string,
  options: { readonly kind: ExternalModCommandKind; readonly allowEmpty: boolean }
): unknown {
  const trimmed = stdout.trim()
  if (isEmpty(trimmed)) {
    if (options.allowEmpty) return undefined
    throw new AppError('VALIDATION', `外部 Mod ${options.kind} stdout 必须返回单个 JSON 值。`)
  }
  try {
    // 这里只产出 JSON 数据，不把 command 输出 spread/assign 到任何宿主对象。
    return JSON.parse(trimmed) as unknown
  } catch (error) {
    throw new AppError('VALIDATION', `外部 Mod ${options.kind} stdout 必须是单个 JSON 值。`, error)
  }
}

export {
  assertExternalModCommandPermissions,
  buildExternalModProcessTreeTerminationPlan,
  ExternalModCommandProtocolVersion,
  parseExternalModCommandJsonOutput,
  requestExternalModCommandPermissions,
  runExternalModCommand,
}
export type {
  ExternalModCommandPermissionPort,
  ResolvedExternalModCommand,
}
