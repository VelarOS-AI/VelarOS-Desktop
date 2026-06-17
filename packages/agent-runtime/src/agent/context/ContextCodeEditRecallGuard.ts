import type { ModelMessage } from 'ai'

import { WorkspaceMutationToolNames } from '@velaros/core/constants/workspaceToolNames'

export interface ContextCodeEditRecallGuardInput {
  messages: readonly ModelMessage[]
  toolName: string
  recalledRefs: readonly string[]
  editToolNames?: readonly string[]
}

export interface ContextCodeEditRecallGuardDecision {
  allowed: boolean
  reason: string
  missingRefs: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value)
}

export function isPrunedCodeRecallCandidateText(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed.includes('attention-code-pruned-context-handle')) return false

  return trimmed.startsWith('{') || trimmed.startsWith('[')
}

function parseMaybeJson(value: unknown): unknown {
  if (!isString(value)) return value
  const trimmed = value.trim()
  if (!isPrunedCodeRecallCandidateText(trimmed)) return value

  try {
    return JSON.parse(trimmed)
  } catch {
    return value
  }
}

function collectPrunedCodeRecallRefs(value: unknown, refs: Set<string>): void {
  const parsed = parseMaybeJson(value)
  if (!isObject(parsed)) return

  if (isArray(parsed)) {
    parsed.forEach((item) => collectPrunedCodeRecallRefs(item, refs))
    return
  }

  const record = parsed as Record<string, unknown>
  if (record.__contextRef === 'attention-code-pruned-context-handle') {
    const recall = record.recall
    if (isRecord(recall)) {
      const args = recall.args
      if (isRecord(args) && isString(args.ref)) refs.add(args.ref)
    }
  }

  Object.values(record).forEach((item) => collectPrunedCodeRecallRefs(item, refs))
}

function collectMessagePrunedCodeRecallRefs(messages: readonly ModelMessage[]): string[] {
  const refs = new Set<string>()

  messages.forEach((message) => {
    collectPrunedCodeRecallRefs(message.content, refs)
  })

  return [...refs].sort((left, right) => left.localeCompare(right))
}

export class ContextCodeEditRecallGuard {
  public evaluate(input: ContextCodeEditRecallGuardInput): ContextCodeEditRecallGuardDecision {
    const editToolNames = new Set<string>([
      ...WorkspaceMutationToolNames,
      'workspace_apply_edit',
      ...(input.editToolNames ?? []),
    ])
    if (!editToolNames.has(input.toolName)) return {
        allowed: true,
        reason: 'tool is not a workspace edit tool',
        missingRefs: [],
      }

    const requiredRefs = collectMessagePrunedCodeRecallRefs(input.messages)
    const recalledRefs = new Set(input.recalledRefs)
    const missingRefs = requiredRefs.filter((ref) => !recalledRefs.has(ref))
    if (missingRefs.isEmpty) return {
        allowed: true,
        reason: 'all pruned code contexts were recalled before edit',
        missingRefs: [],
      }

    return {
      allowed: false,
      reason: `workspace edit requires recall_context for pruned code refs before editing: ${missingRefs.join(', ')}`,
      missingRefs,
    }
  }
}
