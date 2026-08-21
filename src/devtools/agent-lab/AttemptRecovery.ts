import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import type { VelarHooksObservationBaseline } from '@velaros-ai/agent-lab/drivers'

export type CampaignAttemptState = 'prepared' | 'sending' | 'sent' | 'settled' | 'interrupted'

export interface CampaignAttemptIdentity {
  readonly taskId: string
  readonly taskDigest: string
  readonly runtimeDigest: string
}

export interface CampaignAttemptRecord extends CampaignAttemptIdentity {
  readonly schema: 'velaros/agent-lab-attempt@3'
  readonly generation: number
  readonly memberSessionId: string
  readonly workspaceRoot: string
  readonly state: CampaignAttemptState
  readonly promptDigest: string | null
  readonly observationBaseline: VelarHooksObservationBaseline | null
  readonly dispatchedAt: number | null
  readonly updatedAt: number
}

export function promptDigest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function isMatchingCampaignAttempt(
  value: CampaignAttemptRecord,
  identity: CampaignAttemptIdentity,
  memberSessionId: string,
  workspaceRoot: string
): boolean {
  return (
    value.taskId === identity.taskId &&
    value.taskDigest === identity.taskDigest &&
    value.runtimeDigest === identity.runtimeDigest &&
    value.memberSessionId === memberSessionId &&
    value.workspaceRoot === workspaceRoot
  )
}

export function transcriptContainsPromptDigest(value: unknown, expected: string): boolean {
  return latestTranscriptPromptTimestamp(value, expected) !== null
}

export function latestTranscriptPromptTimestamp(value: unknown, expected: string): number | null {
  if (!value || typeof value !== 'object') return null
  const messages = Array.isArray((value as { messages?: unknown }).messages)
    ? (value as { messages: unknown[] }).messages
    : []
  const timestamps = messages.flatMap((message) => {
    if (!message || typeof message !== 'object') return []
    const record = message as { role?: unknown; blocks?: unknown; timestamp?: unknown }
    if (record.role !== 'user' || !Array.isArray(record.blocks)) return []
    const text = record.blocks
      .flatMap((block) =>
        block &&
        typeof block === 'object' &&
        ((block as { kind?: unknown }).kind === 'text' ||
          (block as { type?: unknown }).type === 'text') &&
        typeof (block as { text?: unknown }).text === 'string'
          ? [(block as { text: string }).text]
          : []
      )
      .join('')
    return promptDigest(text) === expected &&
      typeof record.timestamp === 'number' &&
      Number.isFinite(record.timestamp)
      ? [record.timestamp]
      : []
  })
  return timestamps.length > 0 ? Math.max(...timestamps) : null
}

export async function readCampaignAttempt(path: string): Promise<CampaignAttemptRecord | null> {
  const value = (await readFile(path, 'utf8')
    .then(JSON.parse)
    .catch(() => null)) as Partial<CampaignAttemptRecord> | null
  if (!value || value.schema !== 'velaros/agent-lab-attempt@3') return null
  const baseline = value.observationBaseline
  const validBaseline =
    baseline === null ||
    (typeof baseline === 'object' &&
      Array.isArray(baseline.blockIds) &&
      baseline.blockIds.every((item) => typeof item === 'string') &&
      Array.isArray(baseline.toolCallIds) &&
      baseline.toolCallIds.every((item) => typeof item === 'string'))
  if (
    typeof value.taskId !== 'string' ||
    typeof value.taskDigest !== 'string' ||
    typeof value.runtimeDigest !== 'string' ||
    typeof value.memberSessionId !== 'string' ||
    typeof value.workspaceRoot !== 'string' ||
    typeof value.generation !== 'number' ||
    !Number.isInteger(value.generation) ||
    value.generation < 1 ||
    !['prepared', 'sending', 'sent', 'settled', 'interrupted'].includes(String(value.state)) ||
    (value.promptDigest !== null && typeof value.promptDigest !== 'string') ||
    !validBaseline ||
    (value.state !== 'prepared' && value.observationBaseline === null) ||
    (value.dispatchedAt !== null && typeof value.dispatchedAt !== 'number') ||
    typeof value.updatedAt !== 'number'
  )
    return null
  return value as CampaignAttemptRecord
}

export async function writeCampaignAttempt(
  path: string,
  record: CampaignAttemptRecord
): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, 'utf8')
  await rename(temporary, path)
}
