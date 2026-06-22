/**
 * @test-meta
 * title: Agent 执行预算策略
 * summary: 主进程 · Agent：验证 goal mode 仍保留硬性执行预算，避免无限运行。
 * area: main
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import {
  DefaultExecutionWallClockDeadlineMs,
  DefaultMaxSubAgentsPerExecution,
  DefaultSubAgentSoftDeadlineMs,
  GoalExecutionWallClockDeadlineMs,
  SoloLoopMaxTurnsHardCap,
  SubAgentMaxTurnsHardCap,
} from '@velaros/core/constants/subAgent'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const AgentRunnerSourcePath = resolve(RootDir, 'src/main/agent/AgentRunner.ts')
const SoloLoopSourcePath = resolve(RootDir, 'packages/agent-runtime/src/agent/SoloLoop.ts')
const SubAgentDispatcherSourcePath = resolve(RootDir, 'src/main/agent/SubAgentDispatcher.ts')

test('execution wall clock and sub-agent budgets support complex tasks without disabling turn caps', () => {
  assert.equal(DefaultExecutionWallClockDeadlineMs, 4 * 60 * 60_000)
  assert.equal(GoalExecutionWallClockDeadlineMs, 24 * 60 * 60_000)
  assert.equal(DefaultSubAgentSoftDeadlineMs, 20 * 60_000)
  assert.equal(DefaultMaxSubAgentsPerExecution, 32)
  assert.equal(SoloLoopMaxTurnsHardCap, Number.MAX_SAFE_INTEGER)
  assert.equal(SubAgentMaxTurnsHardCap, Number.MAX_SAFE_INTEGER)
})

test('AgentRunner keeps a wall-clock deadline for goal mode executions', () => {
  const source = readFileSync(AgentRunnerSourcePath, 'utf8')

  assert.doesNotMatch(source, /if\s*\(\s*!isTrue\(config\.goalMode\)\s*\)\s*{\s*executionTimers\.after/s)
  assert.match(source, /resolveExecutionWallClockDeadlineMs/)
  assert.match(source, /GoalExecutionWallClockDeadlineMs/)
})

test('SoloLoop does not disable turn caps just because goal mode is enabled', () => {
  const source = readFileSync(SoloLoopSourcePath, 'utf8')

  assert.doesNotMatch(source, /turnCapDisabled:\s*isTrue\(args\.config\.goalMode\)/)
  assert.match(source, /resolveTurnCapDisabled/)
})

test('SubAgentDispatcher keeps soft deadlines and turn caps for goal mode sub-agents', () => {
  const source = readFileSync(SubAgentDispatcherSourcePath, 'utf8')

  assert.doesNotMatch(source, /isTrue\(request\.config\.goalMode\)\s*\?\s*null\s*:/)
  assert.doesNotMatch(source, /turnCapDisabled:\s*isTrue\(args\.request\.config\.goalMode\)/)
})
