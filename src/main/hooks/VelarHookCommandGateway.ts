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
}

class VelarHookCommandGateway {
  constructor(
    private readonly runtime: VelarHookRuntime,
    private readonly adapters: VelarHookCommandAdapters
  ) {}

  public async execute(command: VelarHookCommand): Promise<VelarHookCommandResult> {
    const commandId = this.normalizeCommandId(command.id)
    this.recordCommandEvent('command.received', command, commandId)

    const validationError = this.validateCommand(command)
    if (validationError) {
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

    this.recordCommandEvent('command.accepted', command, commandId)

    try {
      const data = await this.dispatch(command)
      this.recordCommandEvent('command.completed', command, commandId, { result: data })
      return {
        ok: true,
        commandId,
        kind: command.kind,
        status: 'completed',
        data,
      }
    } catch (error) {
      const normalized = this.normalizeError(error)
      this.recordCommandEvent('command.failed', command, commandId, { error: normalized })
      return {
        ok: false,
        commandId,
        kind: command.kind,
        status: 'failed',
        error: normalized,
      }
    }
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
    }
  }

  private validateCommand(command: VelarHookCommand): Nullable<{ code: string; message: string }> {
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
      workspaceContextId: command.workspaceContextId,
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
