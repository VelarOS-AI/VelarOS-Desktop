import type {
  CapabilityAutoApprovalNotice,
  ContentBlock,
  SystemToolInstallSuggestion,
  ToolCallBlock,
  WorkspaceAutoApprovalNotice,
  WorkspaceSwitchSuggestion,
} from '@shared/types'
import { serializeToolResultForModel } from '@shared/utils/toolResultSerialization'
import type { ChatSession } from '@/hooks/chat'
import { appendTraceEvent, createTraceEvent } from '../session/chatSessionState'
import { appendAssistantBlock } from './chatStreamMessage.shared'
import { clearConnectionRetryState } from './chatStreamRuntime.shared'

const WorkspaceMutationTools = new Set(['manage_workspace_roots'])
const WorkspaceFileMutationTools = new Set([
  'write_file',
  'edit_file',
  'apply_patch',
  'edit_symbol',
  'fuzzy_patch',
])
const WorkspaceFileSuccessfulMutationTools = new Set(['delete_file', 'move_file'])
const BrowserContextMutationTools = new Set([
  'enter_browser_site',
  'leave_browser_site',
  'browser_perform_target_action',
  'browser_write_file',
  'browser_write_artifact',
  'browser_save_page_snapshot',
  'browser_generate_recipe_skeleton',
  'browser_generate_recipe_skeleton_from_snapshot',
  'browser_run_recipe_skeleton',
  'browser_rerun_recipe_from_run',
])

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readBoolean(record: Record<string, unknown> | null, key: string): boolean | null {
  return record && typeof record[key] === 'boolean' ? (record[key] as boolean) : null
}

function hasChangedWorkspaceFile(result: unknown): boolean {
  const record = asRecord(result)
  if (!record) {
    return false
  }

  if (readBoolean(record, 'dryRun') === true || readBoolean(record, 'changed') === false) {
    return false
  }

  const changed = readBoolean(record, 'changed')
  if (changed !== null) {
    return changed
  }

  const changedFiles = record.changedFiles
  return typeof changedFiles === 'number' && changedFiles > 0
}

function shouldRefreshWorkspaceForToolResult(
  toolName: string | undefined,
  result: unknown,
  error?: string
): boolean {
  if (!toolName || error) {
    return false
  }

  if (BrowserContextMutationTools.has(toolName)) {
    return true
  }

  if (WorkspaceFileMutationTools.has(toolName)) {
    return hasChangedWorkspaceFile(result)
  }

  if (WorkspaceFileSuccessfulMutationTools.has(toolName)) {
    return !!asRecord(result)
  }

  if (!WorkspaceMutationTools.has(toolName)) {
    return false
  }

  if (toolName !== 'manage_workspace_roots') {
    return true
  }

  const record = asRecord(result)
  if (!record) {
    return false
  }

  if (Reflect.get(record, 'workspaceSwitchSuggestion')) {
    return false
  }

  const action = Reflect.get(record, 'action')
  const switched = readBoolean(record, 'switched')
  if ((action === 'add' || action === 'switch') && switched === false) {
    return false
  }

  return action !== 'list'
}

function readSystemToolSuggestion(result: unknown): SystemToolInstallSuggestion | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const suggestion = Reflect.get(result, 'systemToolSuggestion')
  if (!suggestion || typeof suggestion !== 'object') {
    return null
  }

  const id = Reflect.get(suggestion, 'id')
  const toolId = Reflect.get(suggestion, 'toolId')
  const label = Reflect.get(suggestion, 'label')
  const command = Reflect.get(suggestion, 'command')
  const packageName = Reflect.get(suggestion, 'packageName')

  if (
    typeof id !== 'string' ||
    typeof toolId !== 'string' ||
    typeof label !== 'string' ||
    typeof command !== 'string' ||
    typeof packageName !== 'string'
  ) {
    return null
  }

  return suggestion as SystemToolInstallSuggestion
}

function hasShownSystemToolSuggestion(
  session: ChatSession,
  suggestion: SystemToolInstallSuggestion
): boolean {
  return session.messages.some((message) =>
    message.blocks.some(
      (block) =>
        block.type === 'system-tool-install-suggestion' && block.suggestion.id === suggestion.id
    )
  )
}

function readCapabilityAutoApprovalNotice(result: unknown): CapabilityAutoApprovalNotice | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const notice = Reflect.get(result, 'capabilityAutoApprovalNotice')
  if (!notice || typeof notice !== 'object') {
    return null
  }

  const id = Reflect.get(notice, 'id')
  const categories = Reflect.get(notice, 'categories')
  const promptFeatures = Reflect.get(notice, 'promptFeatures')
  const reason = Reflect.get(notice, 'reason')
  const message = Reflect.get(notice, 'message')

  if (
    typeof id !== 'string' ||
    !Array.isArray(categories) ||
    !Array.isArray(promptFeatures) ||
    typeof reason !== 'string' ||
    typeof message !== 'string'
  ) {
    return null
  }

  return notice as CapabilityAutoApprovalNotice
}

function hasShownCapabilityAutoApprovalNotice(
  session: ChatSession,
  notice: CapabilityAutoApprovalNotice
): boolean {
  return session.messages.some((message) =>
    message.blocks.some(
      (block) => block.type === 'capability-auto-approval' && block.notice.id === notice.id
    )
  )
}

function readWorkspaceSwitchSuggestion(result: unknown): WorkspaceSwitchSuggestion | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const suggestion = Reflect.get(result, 'workspaceSwitchSuggestion')
  if (!suggestion || typeof suggestion !== 'object') {
    return null
  }

  const id = Reflect.get(suggestion, 'id')
  const path = Reflect.get(suggestion, 'path')
  const reason = Reflect.get(suggestion, 'reason')

  if (typeof id !== 'string' || typeof path !== 'string' || typeof reason !== 'string') {
    return null
  }

  return suggestion as WorkspaceSwitchSuggestion
}

function hasShownWorkspaceSwitchSuggestion(
  session: ChatSession,
  suggestion: WorkspaceSwitchSuggestion
): boolean {
  return session.messages.some((message) =>
    message.blocks.some(
      (block) =>
        block.type === 'workspace-switch-suggestion' && block.suggestion.id === suggestion.id
    )
  )
}

function readWorkspaceAutoApprovalNotice(result: unknown): WorkspaceAutoApprovalNotice | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const notice = Reflect.get(result, 'workspaceAutoApprovalNotice')
  if (!notice || typeof notice !== 'object') {
    return null
  }

  const id = Reflect.get(notice, 'id')
  const path = Reflect.get(notice, 'path')
  const reason = Reflect.get(notice, 'reason')
  const message = Reflect.get(notice, 'message')

  if (
    typeof id !== 'string' ||
    typeof path !== 'string' ||
    typeof reason !== 'string' ||
    typeof message !== 'string'
  ) {
    return null
  }

  return notice as WorkspaceAutoApprovalNotice
}

function hasShownWorkspaceAutoApprovalNotice(
  session: ChatSession,
  notice: WorkspaceAutoApprovalNotice
): boolean {
  return session.messages.some((message) =>
    message.blocks.some(
      (block) => block.type === 'workspace-auto-approval' && block.notice.id === notice.id
    )
  )
}

function hasToolCallBlockInCurrentTurn(session: ChatSession, toolCallId: string): boolean {
  const lastUserIndex = session.messages.findLastIndex((message) => message.role === 'user')
  const currentTurnMessages =
    lastUserIndex >= 0 ? session.messages.slice(lastUserIndex + 1) : session.messages

  return currentTurnMessages.some((message) =>
    message.blocks.some((block) => block.type === 'tool-call' && block.toolCallId === toolCallId)
  )
}

function dedupeToolCallBlocks(blocks: ContentBlock[]): ContentBlock[] {
  const deduped: ContentBlock[] = []
  const seenIndexes = new Map<string, number>()

  blocks.forEach((block) => {
    if (block.type !== 'tool-call') {
      deduped.push(block)
      return
    }

    const existingIndex = seenIndexes.get(block.toolCallId)
    if (typeof existingIndex === 'number') {
      deduped[existingIndex] = block
      return
    }

    seenIndexes.set(block.toolCallId, deduped.length)
    deduped.push(block)
  })

  return deduped
}

export function applyToolCallToSession(
  session: ChatSession,
  payload: {
    toolCallId: string
    toolName: string
    args: Record<string, unknown>
  }
): ChatSession {
  const startedAt = Date.now()
  const toolBlock: ToolCallBlock = {
    type: 'tool-call',
    toolCallId: payload.toolCallId,
    toolName: payload.toolName,
    args: payload.args,
    isRunning: true,
    startedAt,
  }

  if (hasToolCallBlockInCurrentTurn(session, payload.toolCallId)) {
    return session
  }

  const nextSession = clearConnectionRetryState(appendAssistantBlock(session, toolBlock))

  const activeTurn = session.runtime.activeTurn
  const turnPayload = activeTurn === null ? {} : { turn: activeTurn }

  return {
    ...nextSession,
    trace: appendTraceEvent(
      session.trace,
      createTraceEvent('tool-start', {
        ...turnPayload,
        toolCallId: payload.toolCallId,
        toolName: payload.toolName,
        args: payload.args,
      })
    ),
  }
}

export function applyToolResultToSession(
  session: ChatSession,
  payload: {
    toolCallId: string
    result: unknown
    error?: string
  }
): ChatSession {
  const finishedAt = Date.now()
  const latestTraceMatch = [...session.trace]
    .reverse()
    .find((event) => event.toolCallId === payload.toolCallId)
  const toolName = latestTraceMatch?.toolName
  const shouldRefreshWorkspace = shouldRefreshWorkspaceForToolResult(
    toolName,
    payload.result,
    payload.error
  )
  const nextTurn = latestTraceMatch?.turn ?? session.runtime.activeTurn
  const turnPayload = nextTurn === null || nextTurn === undefined ? {} : { turn: nextTurn }

  const nextSession = clearConnectionRetryState({
    ...session,
    updatedAt: Date.now(),
    workspaceVersion: shouldRefreshWorkspace
      ? session.workspaceVersion + 1
      : session.workspaceVersion,
    messages: session.messages.map((message) => ({
      ...message,
      blocks: dedupeToolCallBlocks(
        message.blocks.map((block): ContentBlock => {
          if (block.type === 'tool-call' && block.toolCallId === payload.toolCallId) {
            return {
              ...block,
              result: payload.result,
              serializedResult: serializeToolResultForModel(payload.result),
              error: payload.error,
              isRunning: false,
              finishedAt,
            }
          }

          return block
        })
      ),
    })),
    trace: appendTraceEvent(
      session.trace,
      createTraceEvent('tool-finish', {
        ...turnPayload,
        toolCallId: payload.toolCallId,
        toolName,
        result: payload.result,
        error: payload.error,
      })
    ),
  })

  const suggestion = readSystemToolSuggestion(payload.result)
  if (suggestion && !hasShownSystemToolSuggestion(nextSession, suggestion)) {
    return appendAssistantBlock(nextSession, {
      type: 'system-tool-install-suggestion',
      suggestion,
    })
  }

  const capabilityAutoApprovalNotice = readCapabilityAutoApprovalNotice(payload.result)
  const sessionWithCapabilityAutoApproval =
    capabilityAutoApprovalNotice &&
    !hasShownCapabilityAutoApprovalNotice(nextSession, capabilityAutoApprovalNotice)
      ? appendAssistantBlock(nextSession, {
          type: 'capability-auto-approval',
          notice: capabilityAutoApprovalNotice,
        })
      : nextSession

  const workspaceAutoApprovalNotice = readWorkspaceAutoApprovalNotice(payload.result)
  const sessionWithAutoApproval =
    workspaceAutoApprovalNotice &&
    !hasShownWorkspaceAutoApprovalNotice(
      sessionWithCapabilityAutoApproval,
      workspaceAutoApprovalNotice
    )
      ? appendAssistantBlock(sessionWithCapabilityAutoApproval, {
          type: 'workspace-auto-approval',
          notice: workspaceAutoApprovalNotice,
        })
      : sessionWithCapabilityAutoApproval

  const workspaceSwitchSuggestion = readWorkspaceSwitchSuggestion(payload.result)
  if (
    !workspaceSwitchSuggestion ||
    hasShownWorkspaceSwitchSuggestion(sessionWithAutoApproval, workspaceSwitchSuggestion)
  ) {
    return sessionWithAutoApproval
  }

  return appendAssistantBlock(sessionWithAutoApproval, {
    type: 'workspace-switch-suggestion',
    suggestion: workspaceSwitchSuggestion,
  })
}
