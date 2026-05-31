/**
 * @test-meta
 * title: 操作
 * summary: 渲染层 · 功能：验证操作的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { buildWorkbenchActionRunResultEvidence } from '../../../../renderer/src/features/workbench/models/actions/workbenchActionResultEvidence'
import type { ChatMessage } from '../../../../shared/types'

function assistantMessage(blocks: ChatMessage['blocks']): ChatMessage {
  return {
    id: 'assistant-1',
    role: 'assistant',
    blocks,
    timestamp: 1,
  }
}

test('workbench action result evidence extracts summary, changed files, and command verification', () => {
  const evidence = buildWorkbenchActionRunResultEvidence(
    assistantMessage([
      {
        type: 'text',
        text: 'Implemented workbench result backflow.\n\nVerification passed.',
      },
      {
        type: 'tool-call',
        toolCallId: 'write-1',
        toolName: 'velaros_workspace_apply_edit',
        args: { transactionId: 'change-1' },
        result: {
          status: 'applied',
          transactionId: 'change-1',
          changedFiles: ['src/App.tsx'],
          oldRevisions: {},
          newRevisions: {},
        },
      },
      {
        type: 'tool-call',
        toolCallId: 'command-1',
        toolName: 'run_command',
        args: { command: 'bun run check' },
        result: {
          command: 'bun run check',
          exitCode: 0,
          success: true,
          stdout: '524 tests passed',
          stderr: '',
        },
      },
    ])
  )

  assert.equal(
    evidence.resultSummary,
    'Implemented workbench result backflow. Verification passed.'
  )
  assert.equal(
    evidence.resultDetails,
    'Implemented workbench result backflow.\n\nVerification passed.'
  )
  assert.deepEqual(evidence.changedFiles, ['src/App.tsx'])
  assert.deepEqual(evidence.verificationEvidence, {
    command: 'bun run check',
    success: true,
    exitCode: 0,
    summary: 'stdout: 524 tests passed',
  })
})

test('workbench action result evidence falls back to runtime errors', () => {
  const evidence = buildWorkbenchActionRunResultEvidence(undefined, 'Provider API key is invalid')

  assert.equal(evidence.resultSummary, 'Provider API key is invalid')
  assert.equal(evidence.resultDetails, 'Provider API key is invalid')
  assert.deepEqual(evidence.changedFiles, [])
  assert.equal(evidence.verificationEvidence, null)
})

test('workbench action result evidence extracts verification plan failures', () => {
  const evidence = buildWorkbenchActionRunResultEvidence(
    assistantMessage([
      {
        type: 'tool-call',
        toolCallId: 'verification-1',
        toolName: 'run_verification_plan',
        args: { goal: 'quick' },
        result: {
          overallStatus: 'failed',
          steps: [
            {
              suggestion: { command: 'bun test' },
              result: {
                command: 'bun test',
                exitCode: 1,
                success: false,
                stdout: '',
                stderr: 'one test failed',
              },
            },
          ],
        },
      },
    ])
  )

  assert.deepEqual(evidence.verificationEvidence, {
    command: 'bun test',
    success: false,
    exitCode: 1,
    summary: 'overall: failed\nstderr: one test failed',
  })
})
