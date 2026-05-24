import type { ChatProviderId } from '../types/system'

export const OllamaProviderId = 'ollama' satisfies ChatProviderId

export const OllamaEnvNames = {
  baseURL: 'VELAROS_OLLAMA_BASE_URL',
  chatModel: 'VELAROS_OLLAMA_CHAT_MODEL',
  embeddingModel: 'VELAROS_OLLAMA_EMBEDDING_MODEL',
  contextWindow: 'VELAROS_OLLAMA_CONTEXT_WINDOW',
} as const

type ProcessEnv = Record<string, string | undefined>

function getProcessEnv(): ProcessEnv {
  return (globalThis as typeof globalThis & { process?: { env?: ProcessEnv } }).process?.env ?? {}
}

function readEnvString(name: string): string {
  return (getProcessEnv()[name] ?? '').trim()
}

function readPositiveIntegerEnv(name: string): Nullable<number> {
  const raw = readEnvString(name)
  if (!raw) {
    return null
  }

  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null
  }

  return Math.floor(parsed)
}

function trimTrailingSlash(value: string): string {
  return value.trim().replace(/\/+$/u, '')
}

function normalizeOllamaBaseURL(value: string): string {
  const raw = trimTrailingSlash(value)
  const trimmed = raw && !/^https?:\/\//iu.test(raw) ? `http://${raw}` : raw
  if (!trimmed) {
    return ''
  }

  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`
}

export function resolveOllamaBaseURL(defaultBaseURL: string): string {
  const configured = readEnvString(OllamaEnvNames.baseURL) || readEnvString('OLLAMA_HOST')
  return normalizeOllamaBaseURL(configured || defaultBaseURL)
}

export function resolveOllamaChatModel(defaultModel = ''): string {
  return readEnvString(OllamaEnvNames.chatModel) || defaultModel
}

export function resolveOllamaEmbeddingModel(defaultModel = ''): string {
  return readEnvString(OllamaEnvNames.embeddingModel) || defaultModel
}

export function resolveOllamaContextWindow(defaultContextWindow?: number): Nullable<number> {
  return toNullable(readPositiveIntegerEnv(OllamaEnvNames.contextWindow) ?? defaultContextWindow)
}

export function resolveOllamaVisibleChatModels(defaultModel = '', selectedModel = ''): string[] {
  const models = [resolveOllamaChatModel(defaultModel), selectedModel.trim()].filter(
    (model) => !model.isBlank
  )

  return [...new Set(models)]
}
