import { isNumber, isObject, isPresent, isString } from '@velaros/core/typeGuards'

import type { AgentDeveloperContext, AgentSurfaceId } from '@shared/types'
import { createLocalStorageJsonStore, type StorageLike } from '@utils/storage'

export const WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY = 'velaros.workbench.chat-draft-handoff.v1'
const DEFAULT_MAX_AGE_MS = 60_000
const WorkbenchActionAgentSurfaceId = 'workbench-ai' satisfies AgentSurfaceId

export interface WorkbenchChatDraftHandoff {
  id: string
  prompt: string
  actionRunId: Nullable<string>
  agentSurfaceId: Nullable<AgentSurfaceId>
  developerContext: Nullable<AgentDeveloperContext>
  createdAt: number
}

function createHandoffId(): string {
  return `workbench-draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function normalizeHandoff(value: unknown): Nullable<WorkbenchChatDraftHandoff> {
  if (!value || !isObject(value)) {
    return null
  }

  const parsed = value as Partial<WorkbenchChatDraftHandoff>
  if (
    !isString(parsed.id) ||
    !isString(parsed.prompt) ||
    (isPresent(parsed.actionRunId) && !isString(parsed.actionRunId)) ||
    (isPresent(parsed.agentSurfaceId) && parsed.agentSurfaceId !== WorkbenchActionAgentSurfaceId) ||
    isPresent(parsed.developerContext) ||
    !isNumber(parsed.createdAt)
  ) {
    return null
  }

  return {
    id: parsed.id,
    prompt: parsed.prompt,
    actionRunId: isString(parsed.actionRunId) ? parsed.actionRunId : null,
    agentSurfaceId: parsed.agentSurfaceId ?? null,
    developerContext: null,
    createdAt: parsed.createdAt,
  }
}

const workbenchChatDraftHandoffStore = createLocalStorageJsonStore<
  Nullable<WorkbenchChatDraftHandoff>
>({
  key: WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY,
  fallback: null,
  normalize: normalizeHandoff,
})

export function writeWorkbenchChatDraftHandoff(
  prompt: string,
  actionRunId: Nullable<string> = null,
  agentSurfaceId: Nullable<AgentSurfaceId> = WorkbenchActionAgentSurfaceId,
  storage?: StorageLike
): Nullable<WorkbenchChatDraftHandoff> {
  const normalizedPrompt = prompt.trim()
  if (!normalizedPrompt) {
    return null
  }

  const handoff = {
    id: createHandoffId(),
    prompt: normalizedPrompt,
    actionRunId,
    agentSurfaceId,
    developerContext: null,
    createdAt: Date.now(),
  }
  workbenchChatDraftHandoffStore.write(handoff, storage)
  return handoff
}

export function takeWorkbenchChatDraftHandoff(
  now = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  storage?: StorageLike
): Nullable<WorkbenchChatDraftHandoff> {
  const handoff = workbenchChatDraftHandoffStore.read(storage)
  workbenchChatDraftHandoffStore.remove(storage)

  if (!handoff || now - handoff.createdAt > maxAgeMs) {
    return null
  }

  return handoff
}
