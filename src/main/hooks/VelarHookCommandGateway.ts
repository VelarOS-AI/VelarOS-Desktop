import { randomUUID } from 'node:crypto'

import type {
  VelarHookCommand,
  VelarHookCommandResult,
  VelarHookEventKind,
} from '@velaros/core/types'

import type { VelarHookRuntime } from './VelarHookRuntime'

interface VelarHookCommandAdapters {
  sendTask: (command: Extract<VelarHookCommand, { kind: 'send_task' }>) => Promise<Record<string, unknown>>
  abortSession: (
    command: Extract<VelarHookCommand, { kind: 'abort_session' }>
  ) => Promise<Record<string, unknown>>
  provideGuidance: (
    command: Extract<VelarHookCommand, { kind: 'provide_guidance' }>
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
  /** 把传入 id（可能是 folder 或成员 id）解析到「成员（工作区）会话 id」，统一 send/读/控的寻址。 */
  resolveSessionId: (rawSessionId: string) => Promise<{ sessionId: string; found: boolean }>
}

class VelarHookCommandGateway {
  constructor(
    private readonly runtime: VelarHookRuntime,
    private readonly adapters: VelarHookCommandAdapters
  ) {}

  public async execute(command: VelarHookCommand): Promise<VelarHookCommandResult> {
    const commandId = this.normalizeCommandId(command.id)

    const validationError = this.validateCommand(command)
    if (validationError) {
      this.recordCommandEvent('command.received', command, commandId)
      this.recordCommandEvent('command.rejected', command, commandId, {
        error: validationError,
      })
      return {
        ok: false,
        commandId,
        kind: command.kind,
        status: 'rejected',
        error: validationError,
      }
    }

    // 统一寻址：把 folder/成员 id 解析到成员 id，用解析后的 command 记录事件 + 派发，
    // 让命令生命周期事件与 agent 执行事件落在同一成员 id 下（修复事件流被拆成两半）。
    const resolved = await this.resolveCommandSession(command)
    const resolvedCommand = { ...command, sessionId: resolved.sessionId } as VelarHookCommand

    this.recordCommandEvent('command.received', resolvedCommand, commandId)
    this.recordCommandEvent('command.accepted', resolvedCommand, commandId)

    try {
      const data = await this.dispatch(resolvedCommand)
      const enriched =
        command.kind === 'list_sessions'
          ? data
          : { ...data, resolvedSessionId: resolved.sessionId, sessionFound: resolved.found }
      this.recordCommandEvent('command.completed', resolvedCommand, commandId, { result: enriched })
      return {
        ok: true,
        commandId,
        kind: command.kind,
        status: 'completed',
        data: enriched,
      }
    } catch (error) {
      const normalized = this.normalizeError(error)
      this.recordCommandEvent('command.failed', resolvedCommand, commandId, { error: normalized })
      return {
        ok: false,
        commandId,
        kind: command.kind,
        status: 'failed',
        error: normalized,
      }
    }
  }

  /** list_sessions 无需 sessionId；其余命令把 folder/成员 id 解析到成员 id。 */
  private async resolveCommandSession(
    command: VelarHookCommand
  ): Promise<{ sessionId: string; found: boolean }> {
    if (command.kind === 'list_sessions' || !this.isNonBlank(command.sessionId)) {
      return { sessionId: (command.sessionId ?? '').trim(), found: true }
    }
    return this.adapters.resolveSessionId(command.sessionId.trim())
  }

  private dispatch(command: VelarHookCommand): Promise<Record<string, unknown>> {
    switch (command.kind) {
      case 'send_task':
        return this.adapters.sendTask(command)
      case 'abort_session':
        return this.adapters.abortSession(command)
      case 'provide_guidance':
        return this.adapters.provideGuidance(command)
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
    }
  }

  private validateCommand(command: VelarHookCommand): Nullable<{ code: string; message: string }> {
    // list_sessions 是会话发现命令，无需 sessionId。
    if (command.kind === 'list_sessions') return null

    if (!this.isNonBlank(command.sessionId)) return { code: 'INVALID_SESSION', message: 'sessionId is required.' }

    switch (command.kind) {
      case 'send_task':
      case 'provide_guidance':
        if (!this.isNonBlank(command.message)) return { code: 'INVALID_MESSAGE', message: 'message is required.' }
        return null
      case 'abort_session':
      case 'get_status':
      case 'get_transcript':
      case 'get_debug':
      case 'resolve_confirmation':
      case 'get_runtime_status':
      case 'wait_for_idle':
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
