import { getModelProviderManifest } from '../constants/chat'
import type { ChatProviderId } from '../types'

const EmbeddingAdapterKinds = new Set([
  'openai-sdk',
  'openai-compatible',
  'provider-script',
  'custom-js',
])

export const AirJellyDefaultEmbeddingModelId = 'airjelly/default-embedding'

const DefaultEmbeddingModelsByProvider: Partial<Record<ChatProviderId, string>> = {
  velar: 'velar/embedding',
  airjelly: AirJellyDefaultEmbeddingModelId,
  openai: 'text-embedding-3-large',
  openrouter: 'openai/text-embedding-3-large',
  qwen: 'text-embedding-v4',
  zhipu: 'embedding-3',
  mistral: 'mistral-embed',
  ollama: 'nomic-embed-text',
  freellmapi: 'text-embedding-3-large',
  custom: 'text-embedding-3-large',
}

function normalizeCandidateModel(value: string): string {
  return value.trim()
}

function getEmbeddingCandidateScore(model: string): number {
  const normalized = model.toLowerCase()
  if (normalized.includes('text-embedding-3-large')) return 100
  if (normalized.includes('text-embedding-3-small')) return 95
  if (normalized.includes('text-embedding')) return 90
  if (normalized.includes('embedding')) return 80
  if (normalized.includes('mistral-embed')) return 75
  if (normalized.includes('embed')) return 70
  if (normalized.includes('bge') || normalized.includes('nomic') || normalized.includes('jina'))
    return 60
  if (/(^|[-_/])e5($|[-_/])/u.test(normalized)) return 55

  return 0
}

export interface AutoEmbeddingSelectionInput {
  provider: ChatProviderId
  candidateModels?: readonly string[]
}

export interface AutoEmbeddingSelection {
  provider: ChatProviderId
  model: string
}

export function isModelProviderEmbeddingCapable(provider: ChatProviderId): boolean {
  return EmbeddingAdapterKinds.has(getModelProviderManifest(provider).adapterKind)
}

export function resolveDefaultEmbeddingModelForProvider(provider: ChatProviderId): string {
  return DefaultEmbeddingModelsByProvider[provider] ?? ''
}

export function selectEmbeddingModelCandidate(candidateModels: readonly string[]): string {
  let bestModel = ''
  let bestScore = 0

  for (const rawCandidate of candidateModels) {
    const candidate = normalizeCandidateModel(rawCandidate)
    if (candidate.isBlank) continue

    const score = getEmbeddingCandidateScore(candidate)
    if (score > bestScore) {
      bestModel = candidate
      bestScore = score
    }
  }

  return bestModel
}

export function filterEmbeddingModelCandidates(candidateModels: readonly string[]): string[] {
  return candidateModels
    .map(normalizeCandidateModel)
    .filter((candidate, index, list) => {
      if (candidate.isBlank || list.indexOf(candidate) !== index) return false
      return getEmbeddingCandidateScore(candidate) > 0 || candidate === AirJellyDefaultEmbeddingModelId
    })
}

export function resolveAutoEmbeddingSelection({
  provider,
  candidateModels = [],
}: AutoEmbeddingSelectionInput): AutoEmbeddingSelection {
  return {
    provider,
    model:
      selectEmbeddingModelCandidate(candidateModels) ||
      resolveDefaultEmbeddingModelForProvider(provider),
  }
}
