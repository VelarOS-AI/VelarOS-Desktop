import assert from 'node:assert/strict'
import test from 'node:test'
import { systemSelfIterationTools } from '../../../main/tools/collections/system/SystemSelfIterationTools'
import type { ToolContext } from '../../../main/tools/ToolTypes'
import type {
  SelfIterationTargetChatRequest,
  SelfIterationTargetChatResult,
  ToolConfirmationDecisionOptions,
} from '../../../shared/types'

function createChatResult(): SelfIterationTargetChatResult {
  return {
    generatedAt: 1,
    target: {
      status: 'running',
      command: 'bun run build',
      cwd: '/repo-target',
      workspace: null,
      pid: 123,
      remoteDebuggingPort: 9222,
      startedAt: 1,
      updatedAt: 1,
      exitedAt: null,
      exitCode: null,
      signal: null,
      logPath: null,
      recentOutput: '',
      error: null,
    },
    debugPort: 9222,
    pageId: 'page-1',
    sent: true,
    status: null,
    error: null,
  }
}

test('self-iteration target tools are available only inside the workbench context', () => {
  assert.equal(
    systemSelfIterationTools.chat_with_self_iteration_target.isAvailable?.({
      developerContext: null,
    } as ToolContext),
    false
  )
  assert.equal(
    systemSelfIterationTools.chat_with_self_iteration_target.isAvailable?.({
      developerContext: 'self-iteration-workbench',
    } as ToolContext),
    true
  )
})

test('chat_with_self_iteration_target requires manual dev confirmation before sending', async () => {
  let confirmationRequiresManual = false
  let sentMessage: string | null = null
  const result = await systemSelfIterationTools.chat_with_self_iteration_target.execute(
    {
      message: 'verify the promoted change',
      purpose: 'check target chat bridge',
    },
    {
      abortSignal: new AbortController().signal,
      developerContext: 'self-iteration-workbench',
      execution: {
        awaitConfirmationDecision: async (
          _message: string,
          _abortSignal?: AbortSignal,
          options?: ToolConfirmationDecisionOptions
        ) => {
          confirmationRequiresManual = options?.requireManualApproval === true
          return { approved: true, message: null }
        },
      },
      selfIteration: {
        chatWithTarget: async (request: Omit<SelfIterationTargetChatRequest, 'workspaceRoot'>) => {
          sentMessage = request.message
          return createChatResult()
        },
      },
    } as unknown as ToolContext
  )

  assert.equal(confirmationRequiresManual, true)
  assert.equal(sentMessage, 'verify the promoted change')
  assert.equal((result as SelfIterationTargetChatResult).sent, true)
})

test('chat_with_self_iteration_target skips sending when dev confirmation is denied', async () => {
  let sent = false
  const result = (await systemSelfIterationTools.chat_with_self_iteration_target.execute(
    {
      message: 'verify the promoted change',
    },
    {
      abortSignal: new AbortController().signal,
      developerContext: 'self-iteration-workbench',
      execution: {
        awaitConfirmationDecision: async () => ({ approved: false, message: 'not now' }),
      },
      selfIteration: {
        chatWithTarget: async () => {
          sent = true
          return createChatResult()
        },
      },
    } as unknown as ToolContext
  )) as { skipped: boolean; message: string }

  assert.equal(sent, false)
  assert.equal(result.skipped, true)
  assert.equal(result.message, 'not now')
})
