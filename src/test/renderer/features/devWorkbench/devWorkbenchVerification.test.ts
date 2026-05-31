/**
 * @test-meta
 * title: 迭代验证
 * summary: 渲染层 · 功能：验证迭代验证的核心行为与回归场景。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  extractVerificationEvidence,
  formatVerificationEvidenceForPrompt,
  getLatestVerificationEvidence,
  isFailedVerificationEvidence,
  summarizeVerificationEvidence,
} from '../../../../renderer/src/features/devWorkbench/devWorkbench/devWorkbenchVerification'
import type { ChatTraceEvent } from '../../../../renderer/src/hooks/chat'

function toolStart(
  toolCallId: string,
  args: Record<string, unknown>,
  timestamp = 1
): ChatTraceEvent {
  return {
    id: `start-${toolCallId}`,
    kind: 'tool-start',
    timestamp,
    toolCallId,
    toolName: 'run_command',
    args,
  }
}

function toolFinish(
  toolCallId: string,
  result: Record<string, unknown>,
  timestamp = 2,
  error?: string
): ChatTraceEvent {
  return {
    id: `finish-${toolCallId}`,
    kind: 'tool-finish',
    timestamp,
    toolCallId,
    toolName: 'run_command',
    result,
    error,
  }
}

test('extractVerificationEvidence captures failed workspace verification details', () => {
  const trace: ChatTraceEvent[] = [
    toolStart('tool-1', { command: 'bun run check', cwd: '.' }),
    toolFinish('tool-1', {
      command: 'bun run check',
      cwd: '/tmp/project',
      exitCode: 1,
      signal: null,
      stdout: '136 pass\n1 fail\n',
      stderr: 'error TS2322: Type mismatch\n',
      durationMs: 1234,
      timedOut: false,
      success: false,
      verification: {
        kind: 'typecheck',
        status: 'failed',
        issues: ['error TS2322: Type mismatch'],
      },
    }),
  ]

  const evidence = extractVerificationEvidence(trace)

  assert.equal(evidence.length, 1)
  assert.equal(evidence[0].command, 'bun run check')
  assert.equal(evidence[0].cwd, '/tmp/project')
  assert.equal(evidence[0].exitCode, 1)
  assert.equal(evidence[0].verificationKind, 'typecheck')
  assert.equal(evidence[0].verificationStatus, 'failed')
  assert.equal(evidence[0].success, false)
  assert.deepEqual(evidence[0].issues, ['error TS2322: Type mismatch'])
  assert.equal(isFailedVerificationEvidence(evidence[0]), true)
})

test('extractVerificationEvidence falls back to tool-start command for tool errors', () => {
  const trace: ChatTraceEvent[] = [
    toolStart('tool-1', { command: 'bun run test', cwd: 'packages/app' }),
    toolFinish('tool-1', {}, 2, 'Process failed before producing a command result'),
  ]

  const evidence = getLatestVerificationEvidence(trace)

  assert.ok(evidence)
  assert.equal(evidence.command, 'bun run test')
  assert.equal(evidence.cwd, 'packages/app')
  assert.equal(evidence.verificationStatus, 'failed')
  assert.equal(evidence.error, 'Process failed before producing a command result')
  assert.equal(summarizeVerificationEvidence(evidence), 'bun run test · failed · 退出 -')
})

test('extractVerificationEvidence ignores successful non-verification commands', () => {
  const trace: ChatTraceEvent[] = [
    toolStart('tool-1', { command: 'git status --short' }),
    toolFinish('tool-1', {
      command: 'git status --short',
      exitCode: 0,
      stdout: '',
      stderr: '',
      durationMs: 12,
      timedOut: false,
      success: true,
    }),
  ]

  assert.deepEqual(extractVerificationEvidence(trace), [])
})

test('formatVerificationEvidenceForPrompt includes actionable tails and issue list', () => {
  const trace: ChatTraceEvent[] = [
    toolStart('tool-1', { command: 'bun run build' }),
    toolFinish('tool-1', {
      command: 'bun run build',
      exitCode: null,
      signal: 'SIGTERM',
      stdout: 'build output',
      stderr: 'build timed out',
      durationMs: 600000,
      timedOut: true,
      success: false,
      verification: {
        kind: 'build',
        status: 'timed-out',
        issues: ['build timed out'],
      },
    }),
  ]

  const evidence = getLatestVerificationEvidence(trace)
  const prompt = formatVerificationEvidenceForPrompt(evidence)

  assert.ok(prompt.includes('命令：bun run build'))
  assert.ok(prompt.includes('状态：timed-out'))
  assert.ok(prompt.includes('- build timed out'))
  assert.ok(prompt.includes('stderr 尾部：\nbuild timed out'))
})
