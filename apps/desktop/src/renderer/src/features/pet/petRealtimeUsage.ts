import { useEffect, useMemo, useState } from 'react'
import { isArray, isFiniteNumber, isObject, isPresent, isString, optionalWhen } from '@velaros-ai/core'
import type { StreamUsageTelemetryPayload } from '@velaros-ai/core/types'
import type { ChatProviderId } from '@velaros-ai/model-runtime/contracts'

import type { PetRealtimeUsage } from './petRealtimeTransport'

const PetRealtimeUsageStorageKey = 'velaros.pet.realtime-usage.v1'
const PetRealtimeUsageChangedEvent = 'velaros:pet-realtime-usage-changed'
const MaxStoredRecords = 2_000
const MaxRecordAgeMs = 366 * 24 * 60 * 60_000

interface StoredPetRealtimeUsage {
  id: string
  accountId?: string
  provider: ChatProviderId
  model: string
  inputTokens: number
  outputTokens: number
  totalTokens: number
  cachedInputTokens: number
  timestamp: number
}

export interface PetRealtimeUsageSourceSession {
  selectedProvider: ChatProviderId
  selectedModel: string
  runtime: { usageTelemetry: StreamUsageTelemetryPayload[] }
  turnContexts: []
}

function readFiniteTokenCount(value: unknown): number {
  return isFiniteNumber(value) && value >= 0 ? Math.round(value) : 0
}

function parseStoredRecord(value: unknown): Nullable<StoredPetRealtimeUsage> {
  if (!isObject(value)) return null
  const record = value as Record<string, unknown>
  if (
    !isString(record.id) ||
    !isString(record.provider) ||
    !isString(record.model) ||
    !isFiniteNumber(record.timestamp)
  )
    return null
  const inputTokens = readFiniteTokenCount(record.inputTokens)
  const outputTokens = readFiniteTokenCount(record.outputTokens)
  const totalTokens = readFiniteTokenCount(record.totalTokens) || inputTokens + outputTokens
  if (totalTokens <= 0) return null
  return {
    id: record.id,
    accountId: optionalWhen(isString, record.accountId),
    provider: record.provider as ChatProviderId,
    model: record.model,
    inputTokens,
    outputTokens,
    totalTokens,
    cachedInputTokens: readFiniteTokenCount(record.cachedInputTokens),
    timestamp: record.timestamp,
  }
}

function readStoredUsage(): StoredPetRealtimeUsage[] {
  try {
    const raw = window.localStorage.getItem(PetRealtimeUsageStorageKey)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!isArray(parsed)) return []
    const minimumTimestamp = Date.now() - MaxRecordAgeMs
    return parsed
      .map(parseStoredRecord)
      .filter(isPresent)
      .filter((record) => record.timestamp >= minimumTimestamp)
      .slice(-MaxStoredRecords)
  } catch {
    // arch-guard:silent-catch-ok 损坏或不可用的 localStorage 只让本地语音用量暂时为空。
    return []
  }
}

export function recordPetRealtimeUsage(input: {
  accountId?: string
  provider: ChatProviderId
  model: string
  usage: PetRealtimeUsage
}): void {
  const model = input.model.trim()
  if (!model || input.usage.totalTokens <= 0) return
  const accountId = input.accountId?.trim() || undefined
  const responseId = input.usage.responseId?.trim()
  const id = `${accountId ?? 'local'}:${input.provider}:${responseId || crypto.randomUUID()}`
  const records = readStoredUsage()
  if (records.some((record) => record.id === id)) return
  records.push({
    id,
    accountId,
    provider: input.provider,
    model,
    inputTokens: input.usage.inputTokens,
    outputTokens: input.usage.outputTokens,
    totalTokens: input.usage.totalTokens,
    cachedInputTokens: input.usage.cachedInputTokens,
    timestamp: Date.now(),
  })
  try {
    window.localStorage.setItem(
      PetRealtimeUsageStorageKey,
      JSON.stringify(records.slice(-MaxStoredRecords))
    )
    window.dispatchEvent(new Event(PetRealtimeUsageChangedEvent))
  } catch {
    // arch-guard:silent-catch-ok 用量展示是信息性本地缓存，写满时不影响实时语音本身。
  }
}

function buildUsageSessions(accountId?: string): PetRealtimeUsageSourceSession[] {
  return readStoredUsage()
    .filter((record) => !record.accountId || (!!accountId && record.accountId === accountId))
    .map((record) => ({
      selectedProvider: record.provider,
      selectedModel: record.model,
      runtime: {
        usageTelemetry: [
          {
            kind: 'usage-telemetry',
            turn: null,
            provider: record.provider,
            model: record.model,
            inputTokens: record.inputTokens,
            outputTokens: record.outputTokens,
            totalTokens: record.totalTokens,
            reasoningTokens: null,
            cachedInputTokens: record.cachedInputTokens,
            source: 'provider',
            confidence: 'high',
            timestamp: record.timestamp,
          },
        ],
      },
      turnContexts: [],
    }))
}

export function usePetRealtimeUsageSessions(accountId?: string): PetRealtimeUsageSourceSession[] {
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const handleChange = (event: Event): void => {
      if (event instanceof StorageEvent && event.key !== PetRealtimeUsageStorageKey) return
      setRevision((value) => value + 1)
    }
    window.addEventListener('storage', handleChange)
    window.addEventListener(PetRealtimeUsageChangedEvent, handleChange)
    return () => {
      window.removeEventListener('storage', handleChange)
      window.removeEventListener(PetRealtimeUsageChangedEvent, handleChange)
    }
  }, [])
  return useMemo(() => buildUsageSessions(accountId), [accountId, revision])
}
