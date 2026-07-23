import { isString, Log } from '@velaros/core'

import type {
  ContextMemoryReclaimAction,
  ContextMemoryZoneId,
} from './ContextMemoryZones'

export type ContextMemoryBlockSource =
  | 'system'
  | 'message'
  | 'tool-result'
  | 'tool-schema'
  | 'retrieval'
  | 'memory'
  | 'workspace-state'
  | 'active-task'
  | 'pinned-evidence'
  | 'user-constraint'
  | 'diagnostics'

export interface ContextMemoryBlockProvenance {
  source: ContextMemoryBlockSource
  messageIndex?: number
  toolCallId?: string
  toolName?: string
  payloadRef?: string
  filePath?: string
  workspaceRevision?: string
  contentHash?: string
}

export interface ContextMemoryBlockLifecycle {
  pinned: boolean
  activeTask: boolean
  consumed: boolean
  verified: boolean
  stale: boolean
  expired: boolean
  recoverable: boolean
}

export interface ContextMemoryBlockSafety {
  containsUserInstruction: boolean
  containsPermissionDecision: boolean
  containsFailureCause: boolean
  containsUntrustedContent: boolean
  requiresExactQuote: boolean
  statefulToolResult: boolean
  containsSecret: boolean
}

export interface ContextMemoryBlock {
  id: string
  zone: ContextMemoryZoneId
  priority: number
  chars: number
  estimatedTokens: number
  contentText?: string
  provenance?: ContextMemoryBlockProvenance
  lifecycle?: ContextMemoryBlockLifecycle
  safety?: ContextMemoryBlockSafety
  payloadRef?: string
  embedding?: number[]
  hash?: string
  stale?: boolean
  reclaim: ContextMemoryReclaimAction
  content: unknown
}

export interface ContextLedgerEntry {
  id: string
  zone: ContextMemoryZoneId
  chars: number
  estimatedTokens: number
  action: 'inline' | 'reference' | 'dedupe-reference' | 'summary' | 'drop'
  reason: string
  toolCallId?: string
  toolName?: string
  hash?: string
  ref?: string
  zoneReservedTokens?: number
  zoneLimitTokens?: number
  zoneEffectiveLimitTokens?: number
  zoneUsedTokens?: number
  zoneOverBudgetTokens?: number
}

export function estimateBlockChars(value: unknown): number {
  if (isString(value)) return value.length

  try {
    return JSON.stringify(value)?.length ?? String(value).length
  } catch (error) {
    Log.tag('ContextLedger').warn('estimateBlockChars JSON.stringify failed, using string length fallback', { error })
    return String(value).length
  }
}

export function estimateBlockTokens(chars: number): number {
  return Math.max(1, Math.ceil(Math.max(0, chars) / 4))
}
