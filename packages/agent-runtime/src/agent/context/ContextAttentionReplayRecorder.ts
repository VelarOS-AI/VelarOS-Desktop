import { appendFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import type { ChatContextDebugTraceEntry } from '@velaros/core/types'

import type { ProviderRequestFingerprint } from '../../kernel/provider-events'

import type { ContextAttentionRouterMode } from './ContextAttentionPolicyEngine'

export interface ContextAttentionReplayDecisionRecord {
  blockId: string
  action: ChatContextDebugTraceEntry['action']
  score?: LooseOptional<number>
  reason: string
  metadata?: Record<string, unknown>
}

export interface ContextAttentionReplayRecord {
  schemaVersion: 1
  routeId: string
  timestamp: number
  mode: ContextAttentionRouterMode
  budgetTokens: Nullable<number>
  requestFingerprint?: ProviderRequestFingerprint
  decisions: ContextAttentionReplayDecisionRecord[]
}

export interface ContextAttentionReplayRecorder {
  record(record: ContextAttentionReplayRecord): void
}

export class JsonlContextAttentionReplayRecorder implements ContextAttentionReplayRecorder {
  constructor(
    private readonly filePath: string,
    private readonly options: { maxBytes?: LooseOptional<number> } = {}
  ) {}

  public record(record: ContextAttentionReplayRecord): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const line = `${JSON.stringify(record)}\n`
    const maxBytes = Math.max(1, Math.floor(this.options.maxBytes ?? 5_000_000))
    const currentBytes = existsSync(this.filePath) ? statSync(this.filePath).size : 0
    if (currentBytes + Buffer.byteLength(line, 'utf8') > maxBytes) {
      writeFileSync(this.filePath, '', 'utf8')
    }
    appendFileSync(this.filePath, line, 'utf8')
  }
}
