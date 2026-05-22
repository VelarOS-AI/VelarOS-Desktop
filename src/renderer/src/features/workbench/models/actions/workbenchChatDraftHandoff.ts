import { isNumber, isPresent, isString } from '@velaros/core/typeGuards'

import type { AgentDeveloperContext, AgentSurfaceId } from '@shared/types'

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

function parseHandoff(raw: Nullable<string>): Nullable<WorkbenchChatDraftHandoff> {
  if (!raw) {
    return null
  }

  try {
    const parsed = JSON.parse(raw) as Partial<WorkbenchChatDraftHandoff>
    if (
      !isString(parsed.id) ||
      !isString(parsed.prompt) ||
      (isPresent(parsed.actionRunId) && !isString(parsed.actionRunId)) ||
      (isPresent(parsed.agentSurfaceId) &&
        parsed.agentSurfaceId !== WorkbenchActionAgentSurfaceId) ||
      (isPresent(parsed.developerContext) &&
        parsed.developerContext !== 'self-iteration-workbench') ||
      !isNumber(parsed.createdAt)
    ) {
      return null
    }

    const legacySurfaceId =
      parsed.developerContext === 'self-iteration-workbench' ? WorkbenchActionAgentSurfaceId : null

    return {
      id: parsed.id,
      prompt: parsed.prompt,
      actionRunId: isString(parsed.actionRunId) ? parsed.actionRunId : null,
      agentSurfaceId: parsed.agentSurfaceId ?? legacySurfaceId,
      developerContext: null,
      createdAt: parsed.createdAt,
    }
  } catch {
    // arch-guard:silent-catch-ok 交接草稿是短生命周期 UI 提示，损坏时按无交接处理。
    return null
  }
}

export function writeWorkbenchChatDraftHandoff(
  prompt: string,
  actionRunId: Nullable<string> = null,
  agentSurfaceId: Nullable<AgentSurfaceId> = WorkbenchActionAgentSurfaceId,
  storage: Storage = localStorage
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
  storage.setItem(WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY, JSON.stringify(handoff))
  return handoff
}

export function takeWorkbenchChatDraftHandoff(
  now = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS,
  storage: Storage = localStorage
): Nullable<WorkbenchChatDraftHandoff> {
  const handoff = parseHandoff(storage.getItem(WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY))
  storage.removeItem(WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY)

  if (!handoff || now - handoff.createdAt > maxAgeMs) {
    return null
  }

  return handoff
}
