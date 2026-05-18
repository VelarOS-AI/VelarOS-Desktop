import type { AgentDeveloperContext } from '@shared/types'

export const WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY = 'velaros.workbench.chat-draft-handoff.v1'
const DEFAULT_MAX_AGE_MS = 60_000
const log = globalThis.Log != null ? globalThis.Log.tag('workbench-chat-draft-handoff') : null

export interface WorkbenchChatDraftHandoff {
  id: string
  prompt: string
  actionRunId: Nullable<string>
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
      typeof parsed.id !== 'string' ||
      typeof parsed.prompt !== 'string' ||
      (parsed.actionRunId != null &&
        isPresent(parsed.actionRunId) &&
        typeof parsed.actionRunId !== 'string') ||
      (parsed.developerContext != null &&
        isPresent(parsed.developerContext) &&
        parsed.developerContext !== 'self-iteration-workbench') ||
      typeof parsed.createdAt !== 'number'
    ) {
      return null
    }

    return {
      id: parsed.id,
      prompt: parsed.prompt,
      actionRunId: (isPresent(parsed.actionRunId) ? parsed.actionRunId : null),
      developerContext: (isPresent(parsed.developerContext) ? parsed.developerContext : null),
      createdAt: parsed.createdAt,
    }
  } catch (error) {
    log?.debug('解析 workbench 聊天草稿交接失败，按无交接处理', {
      error: String(error),
    })
    return null
  }
}

export function writeWorkbenchChatDraftHandoff(
  prompt: string,
  actionRunId: Nullable<string> = null,
  developerContext: Nullable<AgentDeveloperContext> = null
): Nullable<WorkbenchChatDraftHandoff> {
  const normalizedPrompt = prompt.trim()
  if (!normalizedPrompt) {
    return null
  }

  const handoff = {
    id: createHandoffId(),
    prompt: normalizedPrompt,
    actionRunId,
    developerContext,
    createdAt: Date.now(),
  }
  localStorage.setItem(WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY, JSON.stringify(handoff))
  return handoff
}

export function takeWorkbenchChatDraftHandoff(
  now = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS
): Nullable<WorkbenchChatDraftHandoff> {
  const handoff = parseHandoff(localStorage.getItem(WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY))
  localStorage.removeItem(WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY)

  if (!handoff || now - handoff.createdAt > maxAgeMs) {
    return null
  }

  return handoff
}
