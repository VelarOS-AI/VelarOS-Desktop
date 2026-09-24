import type { ChatStreamSnapshotItem } from '../index'

export type ChatStreamLogEntry = ChatStreamSnapshotItem

export type ChatStreamLifecyclePhase = 'idle' | 'streaming' | 'terminal'

/** Renderer IPC consumer termination; `user_abort` blocks reconnect recovery. */
export type ChatStreamTerminationReason = 'user_abort' | 'completed' | 'failed'
