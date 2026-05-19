import type { AgentDeveloperContext } from '@shared/types'

export const WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY = 'velaros.workbench.chat-draft-handoff.v1'
const DEFAULT_MAX_AGE_MS = 60_000
const log = Log.tag('workbench-chat-draft-handoff')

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
    if (!isString(parsed.id) ||!isString(parsed.prompt) ||
      (isPresent(parsed.actionRunId) &&!isString(parsed.actionRunId)) ||
      (isPresent(parsed.developerContext) && parsed.developerContext !== 'self-iteration-workbench') ||!isNumber(parsed.createdAt)
    ) {
      return null
    }

    return {
      id: parsed.id,
      prompt: parsed.prompt,
      actionRunId: toNullable(parsed.actionRunId),
      developerContext: toNullable(parsed.developerContext),
      createdAt: parsed.createdAt,
    }
  } catch (error) {
    log.debug('解析 workbench 聊天草稿交接失败，按无交接处理', {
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
