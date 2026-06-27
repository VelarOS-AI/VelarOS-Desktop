export type VelarHookEventKind =
  | 'chat.send.accepted'
  | 'chat.abort.requested'
  | 'session.created'
  | 'session.saved'
  | 'session.loaded'
  | 'session.deleted'
  | 'execution.agent'
  | 'execution.state'
  | 'execution.debug'
  | 'command.received'
  | 'command.accepted'
  | 'command.completed'
  | 'command.rejected'
  | 'command.failed'

export type VelarHookCommandKind =
  | 'send_task'
  | 'abort_session'
  | 'provide_guidance'
  | 'get_status'
  | 'get_transcript'
  | 'get_debug'

export interface VelarHookEvent {
  id: string
  sequence: number
  timestamp: number
  kind: VelarHookEventKind
  source: string
  sessionId?: string
  workspaceContextId?: string
  executionId?: string
  payload: Record<string, unknown>
}

export type VelarHookEventInput = Omit<VelarHookEvent, 'id' | 'sequence' | 'timestamp'> & {
  id?: string
  timestamp?: number
}

export interface VelarHookEventQuery {
  afterSequence?: number
  limit?: number
  sessionId?: string
  workspaceContextId?: string
  kinds?: VelarHookEventKind[]
}

export interface VelarHookSnapshot {
  events: VelarHookEvent[]
  nextSequence: number
  droppedBeforeSequence: number
}

interface VelarHookBaseCommand {
  id?: string
  source?: string
  sessionId: string
  workspaceContextId?: string
  metadata?: Record<string, unknown>
}

export interface VelarHookSendTaskCommand extends VelarHookBaseCommand {
  kind: 'send_task'
  message: string
  workspaceRoot?: string
}

export interface VelarHookAbortSessionCommand extends VelarHookBaseCommand {
  kind: 'abort_session'
  reason?: string
}

export interface VelarHookProvideGuidanceCommand extends VelarHookBaseCommand {
  kind: 'provide_guidance'
  message: string
}

export interface VelarHookGetStatusCommand extends VelarHookBaseCommand {
  kind: 'get_status'
}

/** 读取会话转录（messages：role/text/工具调用 + 截断后的工具结果），用于外部调试分析。 */
export interface VelarHookGetTranscriptCommand extends VelarHookBaseCommand {
  kind: 'get_transcript'
  /** 只取最近 N 条消息；省略取全部。 */
  limit?: number
}

/** 读取会话调试包（等价调试面板下载的 providerTurns），用于外部分析执行链路。 */
export interface VelarHookGetDebugCommand extends VelarHookBaseCommand {
  kind: 'get_debug'
  /** 只取最近 N 轮 turnContext；省略取全部。 */
  limit?: number
}

export type VelarHookCommand =
  | VelarHookSendTaskCommand
  | VelarHookAbortSessionCommand
  | VelarHookProvideGuidanceCommand
  | VelarHookGetStatusCommand
  | VelarHookGetTranscriptCommand
  | VelarHookGetDebugCommand

export interface VelarHookCommandResult {
  ok: boolean
  commandId: string
  kind: VelarHookCommandKind
  status: 'accepted' | 'completed' | 'rejected' | 'failed'
  data?: Record<string, unknown>
  error?: {
    code: string
    message: string
  }
}

export interface VelarHookHttpEndpoint {
  url: string
  host: string
  port: number
}
