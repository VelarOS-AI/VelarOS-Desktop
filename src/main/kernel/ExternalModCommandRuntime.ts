import { spawn } from 'node:child_process'

import { buildCommandSandboxSpawnSpec } from '@main/host/commands/CommandSandbox'
import { isEmpty, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { KernelPermissionBroker } from '@velaros-ai/kernel/contracts/abi'
import { SystemPlatformCompatibility } from '@velaros-ai/system'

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
    ...(killPid === pid ? {} : { fallbackPid: pid }),
    signal,
  }
}

function executeProcessTreeTermination(plan: ExternalModProcessTreeTerminationPlan): void {
  try {
    if (plan.kind === 'command') {
      const terminator = spawn(plan.file, plan.args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
      terminator.unref()
      return
    }
    try {
      process.kill(plan.pid, plan.signal)
    } catch (error) {
      if (!plan.fallbackPid) throw error
      process.kill(plan.fallbackPid, plan.signal)
    }
  } catch {
    // arch-guard:silent-catch-ok 进程可能已在 abort 前退出；无二次状态可清理。
  }
}

function terminateProcessTreeWithEscalation(pid?: number): () => void {
  if (!pid) return () => {}
  executeProcessTreeTermination(buildExternalModProcessTreeTerminationPlan(pid, 'SIGTERM'))
  const timers = new TimerScope({ name: 'ExternalModCommandRuntime.forceKill' })
  timers.after(
    ExternalModCommandForceKillDelayMs,
    () => {
      executeProcessTreeTermination(buildExternalModProcessTreeTerminationPlan(pid, 'SIGKILL'))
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
    let cancelTerminationEscalation = (): void => {}

    const settleError = (error: Error): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      rejectProcess(error)
    }
    const onAbort = (): void => {
      cancelTerminationEscalation = terminateProcessTreeWithEscalation(child.pid)
      settleError(new AppError('PERMISSION', `外部 Mod ${command.kind} 已超时或被中止。`))
    }
    const appendOutput = (current: string, otherStream: string, chunk: Buffer | string): string => {
      const next = current + String(chunk)
      if (byteLength(next) + byteLength(otherStream) <= MaximumExternalModCommandOutputBytes)
        return next
      cancelTerminationEscalation = terminateProcessTreeWithEscalation(child.pid)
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
