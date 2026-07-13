import { randomUUID } from 'node:crypto'

import type {
  VelarHookCommand,
  VelarHookCommandResult,
  VelarHookEventKind,
} from '@velaros/core/types'

import type { CloudSessionAccess } from '../account/CloudSessionAccess'
import { cloudSessionAccess } from '../account/CloudSessionAccess'

import type { VelarHookRuntime } from './VelarHookRuntime'

interface VelarHookCommandAdapters {
  sendTask: (command: Extract<VelarHookCommand, { kind: 'send_task' }>) => Promise<Record<string, unknown>>
  startWorkbenchSession: (
    command: Extract<VelarHookCommand, { kind: 'start_workbench_session' }>
  ) => Promise<Record<string, unknown>>
  abortSession: (
    command: Extract<VelarHookCommand, { kind: 'abort_session' }>
  ) => Promise<Record<string, unknown>>
  provideGuidance: (
    command: Extract<VelarHookCommand, { kind: 'provide_guidance' }>
  ) => Promise<Record<string, unknown>>
  provideInput: (
    command: Extract<VelarHookCommand, { kind: 'provide_input' }>
  ) => Promise<Record<string, unknown>>
  focusSession: (
    command: Extract<VelarHookCommand, { kind: 'focus_session' }>
  ) => Promise<Record<string, unknown>>
  captureWindow: (
    command: Extract<VelarHookCommand, { kind: 'capture_window' }>
  ) => Promise<Record<string, unknown>>
  getStatus: (
    command: Extract<VelarHookCommand, { kind: 'get_status' }>
  ) => Promise<Record<string, unknown>>
  getTranscript: (
    command: Extract<VelarHookCommand, { kind: 'get_transcript' }>
  ) => Promise<Record<string, unknown>>
  getDebug: (
    command: Extract<VelarHookCommand, { kind: 'get_debug' }>
  ) => Promise<Record<string, unknown>>
  resolveConfirmation: (
    command: Extract<VelarHookCommand, { kind: 'resolve_confirmation' }>
  ) => Promise<Record<string, unknown>>
  getRuntimeStatus: (
    command: Extract<VelarHookCommand, { kind: 'get_runtime_status' }>
  ) => Promise<Record<string, unknown>>
  waitForIdle: (
    command: Extract<VelarHookCommand, { kind: 'wait_for_idle' }>
  ) => Promise<Record<string, unknown>>
  listSessions: (
    command: Extract<VelarHookCommand, { kind: 'list_sessions' }>
  ) => Promise<Record<string, unknown>>
  compactSession: (
    command: Extract<VelarHookCommand, { kind: 'compact_session' }>
  ) => Promise<Record<string, unknown>>
  armHandoff: (
    command: Extract<VelarHookCommand, { kind: 'arm_handoff' }>
  ) => Promise<Record<string, unknown>>
  resolveHandoff: (
    command: Extract<VelarHookCommand, { kind: 'resolve_handoff' }>
  ) => Promise<Record<string, unknown>>
  createScheduledTask: (
    command: Extract<VelarHookCommand, { kind: 'create_scheduled_task' }>
  ) => Promise<Record<string, unknown>>
  pluginOp: (
    command: Extract<VelarHookCommand, { kind: 'plugin_op' }>
  ) => Promise<Record<string, unknown>>
  /** 把传入 id（可能是 folder 或成员 id）解析到「成员（工作区）会话 id」，统一 send/读/控的寻址。 */
  resolveSessionId: (rawSessionId: string) => Promise<{ sessionId: string; found: boolean }>
}

class VelarHookCommandGateway {
  constructor(
    private readonly runtime: VelarHookRuntime,
    private readonly adapters: VelarHookCommandAdapters,
    private readonly sessionAccess: Pick<
      CloudSessionAccess,
      'assertAuthenticated'
    > = cloudSessionAccess
  ) {}

  public async execute(command: VelarHookCommand): Promise<VelarHookCommandResult> {
    this.sessionAccess.assertAuthenticated()
    const commandId = this.normalizeCommandId(command.id)
    const materializedCommand = this.materializeCommand(command)

    const validationError = this.validateCommand(materializedCommand)
    if (validationError) {
      this.recordCommandEvent('command.received', materializedCommand, commandId)
      this.recordCommandEvent('command.rejected', materializedCommand, commandId, {
        error: validationError,
      })
      return {
        ok: false,
        commandId,
        kind: materializedCommand.kind,
        status: 'rejected',
        error: validationError,
      }
    }

    // 统一寻址：把 folder/成员 id 解析到成员 id，用解析后的 command 记录事件 + 派发，
    // 让命令生命周期事件与 agent 执行事件落在同一成员 id 下（修复事件流被拆成两半）。
    const resolved = await this.resolveCommandSession(materializedCommand)
    const resolvedCommand = { ...materializedCommand, sessionId: resolved.sessionId } as VelarHookCommand

    this.recordCommandEvent('command.received', resolvedCommand, commandId)
    this.recordCommandEvent('command.accepted', resolvedCommand, commandId)

    try {
      const data = await this.dispatch(resolvedCommand)
      const enriched =
        resolvedCommand.kind === 'list_sessions' ||
        resolvedCommand.kind === 'start_workbench_session' ||
        resolvedCommand.kind === 'plugin_op'
          ? data
          : { ...data, resolvedSessionId: resolved.sessionId, sessionFound: resolved.found }
      this.recordCommandEvent('command.completed', resolvedCommand, commandId, { result: enriched })
      return {
        ok: true,
        commandId,
        kind: resolvedCommand.kind,
        status: 'completed',
        data: enriched,
      }
    } catch (error) {
      const normalized = this.normalizeError(error)
      this.recordCommandEvent('command.failed', resolvedCommand, commandId, { error: normalized })
      return {
        ok: false,
        commandId,
        kind: resolvedCommand.kind,
        status: 'failed',
        error: normalized,
      }
    }
  }

  /** list/start_workbench 无需解析已有 session；其余命令把 folder/成员 id 解析到成员 id。 */
  private async resolveCommandSession(
    command: VelarHookCommand
  ): Promise<{ sessionId: string; found: boolean }> {
    if (
      command.kind === 'list_sessions' ||
      command.kind === 'start_workbench_session' ||
      command.kind === 'plugin_op' ||
      !this.isNonBlank(command.sessionId)
    )
      return { sessionId: (command.sessionId ?? '').trim(), found: true }
    return this.adapters.resolveSessionId(command.sessionId.trim())
  }

  private dispatch(command: VelarHookCommand): Promise<Record<string, unknown>> {
    switch (command.kind) {
      case 'send_task':
        return this.adapters.sendTask(command)
      case 'start_workbench_session':
        return this.adapters.startWorkbenchSession(command)
      case 'abort_session':
        return this.adapters.abortSession(command)
      case 'provide_guidance':
        return this.adapters.provideGuidance(command)
      case 'provide_input':
        return this.adapters.provideInput(command)
      case 'focus_session':
        return this.adapters.focusSession(command)
      case 'capture_window':
        return this.adapters.captureWindow(command)
      case 'get_status':
        return this.adapters.getStatus(command)
      case 'get_transcript':
        return this.adapters.getTranscript(command)
      case 'get_debug':
        return this.adapters.getDebug(command)
      case 'resolve_confirmation':
        return this.adapters.resolveConfirmation(command)
      case 'get_runtime_status':
        return this.adapters.getRuntimeStatus(command)
      case 'wait_for_idle':
        return this.adapters.waitForIdle(command)
      case 'list_sessions':
        return this.adapters.listSessions(command)
      case 'compact_session':
        return this.adapters.compactSession(command)
      case 'arm_handoff':
        return this.adapters.armHandoff(command)
      case 'resolve_handoff':
        return this.adapters.resolveHandoff(command)
      case 'create_scheduled_task':
        return this.adapters.createScheduledTask(command)
      case 'plugin_op':
        return this.adapters.pluginOp(command)
    }
  }

  private validateCommand(command: VelarHookCommand): Nullable<{ code: string; message: string }> {
    // plugin_op 是插件运维命令,无需 sessionId;op 取值与目标插件 id 在边界校验。
    if (command.kind === 'plugin_op') {
      if (command.op !== 'list' && command.op !== 'install' && command.op !== 'set_enabled')
        return { code: 'INVALID_OP', message: 'op must be list, install or set_enabled.' }
      if (command.op !== 'list' && !this.isNonBlank(command.pluginId))
        return { code: 'INVALID_PLUGIN_ID', message: 'pluginId is required for install/set_enabled.' }
      return null
    }

    // list_sessions 是会话发现命令，无需 sessionId，但过滤值仍需在边界校验。
    if (command.kind === 'list_sessions') {
      if (
        isPresent(command.surface) &&
        command.surface !== 'chat' &&
        command.surface !== 'workbench'
      )
        return { code: 'INVALID_SURFACE', message: 'surface must be chat or workbench.' }
      if (isPresent(command.projectRoot) && !this.isNonBlank(command.projectRoot))
        return { code: 'INVALID_PROJECT_ROOT', message: 'projectRoot must not be blank.' }
      return null
    }

    if (command.kind === 'create_scheduled_task') {
      if (!this.isNonBlank(command.name)) return { code: 'INVALID_NAME', message: 'name is required.' }
      if (!this.isNonBlank(command.prompt)) return { code: 'INVALID_PROMPT', message: 'prompt is required.' }
      if (!isPlainObject(command.schedule)) return { code: 'INVALID_SCHEDULE', message: 'schedule is required.' }
      return null
    }

    if (command.kind === 'start_workbench_session') {
      if (!this.isNonBlank(command.projectRoot))
        return { code: 'INVALID_PROJECT_ROOT', message: 'projectRoot is required.' }
      if (!this.isNonBlank(command.message))
        return { code: 'INVALID_MESSAGE', message: 'message is required.' }
      return null
    }

    if (!this.isNonBlank(command.sessionId)) return { code: 'INVALID_SESSION', message: 'sessionId is required.' }

    switch (command.kind) {
      case 'send_task':
      case 'provide_guidance':
        if (!this.isNonBlank(command.message)) return { code: 'INVALID_MESSAGE', message: 'message is required.' }
        return null
      case 'provide_input':
        if (!this.isNonBlank(command.answer)) return { code: 'INVALID_ANSWER', message: 'answer is required.' }
        return null
      case 'resolve_handoff':
        if (!isBoolean(command.approved))
          return { code: 'INVALID_APPROVED', message: 'approved must be a boolean.' }
        return null
      case 'abort_session':
      case 'focus_session':
      case 'capture_window':
      case 'get_status':
      case 'get_transcript':
      case 'get_debug':
      case 'resolve_confirmation':
      case 'get_runtime_status':
      case 'wait_for_idle':
      case 'compact_session':
      case 'arm_handoff':
        return null
      default:
        return { code: 'INVALID_COMMAND', message: 'unsupported hook command.' }
    }
  }

  private recordCommandEvent(
    kind: VelarHookEventKind,
    command: VelarHookCommand,
    commandId: string,
    payload: Record<string, unknown> = {}
  ): void {
    this.runtime.recordEvent({
      kind,
      source: this.normalizeText(command.source, 'external'),
      sessionId: command.sessionId,
      payload: {
        commandId,
        commandKind: command.kind,
        ...payload,
      },
    })
  }

  private normalizeCommandId(id: unknown): string {
    return this.isNonBlank(id) ? id.trim() : randomUUID()
  }

  /** Workbench 新会话允许调用方省略 sessionId；在进入事件/派发链前补成稳定可回传的成员 id。 */
  private materializeCommand(command: VelarHookCommand): VelarHookCommand {
    if (command.kind !== 'start_workbench_session') return command

    return {
      ...command,
      sessionId: this.isNonBlank(command.sessionId)
        ? command.sessionId.trim()
        : `session-hook-${randomUUID()}`,
    }
  }

  private normalizeText(value: unknown, fallback: string): string {
    return this.isNonBlank(value) ? value.trim() : fallback
  }

  private normalizeError(error: unknown): { code: string; message: string } {
    if (error instanceof Error) return {
        code: 'HOOK_COMMAND_FAILED',
        message: error.message,
      }
    return {
      code: 'HOOK_COMMAND_FAILED',
      message: String(error),
    }
  }

  private isNonBlank(value: unknown): value is string {
    return isNonBlankString(value)
  }
}

export { VelarHookCommandGateway }
export type { VelarHookCommandAdapters }
