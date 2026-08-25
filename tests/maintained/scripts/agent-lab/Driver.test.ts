import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DesktopAgentLabObservationScope,
  agentLabHookRetryOverride,
  campaignAttemptWorkspaceState,
  desktopWorkTurnContract,
  desktopWorkspaceContract,
  nativeExecutionBelongsToScenarioWindow,
} from '../../../../src/devtools/agent-lab/Driver'

void describe('Desktop Agent Lab workspace contract', () => {
  void test('keeps system files inside the fixture and routes internal logs through managed continuation', () => {
    const contract = desktopWorkspaceContract('/tmp/fixture', 'system')

    assert.match(contract, /该目录内的绝对路径为合法边界/u)
    assert.match(contract, /受管续取能力/u)
    assert.match(contract, /系统文件能力无权以其绕过工作区/u)
    assert.match(contract, /logPath/u)
  })

  void test('does not weaken project or browser isolation', () => {
    assert.doesNotMatch(desktopWorkspaceContract('/tmp/project', 'project'), /logPath/u)
    assert.doesNotMatch(desktopWorkspaceContract('/tmp/browser', 'browser'), /logPath/u)
  })

  void test('distinguishes a freshly reset task turn from an interrupted continuation', () => {
    const attempt = {
      taskId: 'system-006',
      taskDigest: 'abcdef1234567890',
      runtimeDigest: '123456abcdef7890',
      generation: 2,
    }

    const reset = desktopWorkTurnContract(attempt, 'reset')
    assert.match(reset, /system-006@abcdef123456\.123456abcdef\.g2/u)
    assert.match(reset, /重新准备/u)
    assert.match(reset, /历史对话/u)

    const preserved = desktopWorkTurnContract(attempt, 'preserved')
    assert.match(preserved, /中断后的续跑/u)
    assert.match(preserved, /工作区已保留/u)
    assert.doesNotMatch(preserved, /重新准备/u)
  })

  void test('derives the projected work-turn identity from the durable attempt generation', () => {
    assert.equal(campaignAttemptWorkspaceState(1), 'reset')
    assert.equal(campaignAttemptWorkspaceState(2), 'preserved')
    assert.equal(campaignAttemptWorkspaceState(7), 'preserved')
  })

  void test('inherits the resilient hooks client default unless an override is explicit', () => {
    assert.deepEqual(agentLabHookRetryOverride(undefined), {})
    assert.deepEqual(agentLabHookRetryOverride(''), {})
    assert.deepEqual(agentLabHookRetryOverride('invalid'), {})
    assert.deepEqual(agentLabHookRetryOverride('0'), { retries: 0 })
    assert.deepEqual(agentLabHookRetryOverride('7'), { retries: 7 })
  })

  void test('does not let a stale native receipt terminate a new scenario window', () => {
    const scenarioStartedAt = 100_000
    assert.equal(nativeExecutionBelongsToScenarioWindow(95_000, scenarioStartedAt), true)
    assert.equal(nativeExecutionBelongsToScenarioWindow(94_999, scenarioStartedAt), false)
    assert.equal(nativeExecutionBelongsToScenarioWindow(100_100, scenarioStartedAt), true)
  })

  void test('isolates every sampled task from historical events in its durable conversation', () => {
    assert.equal(DesktopAgentLabObservationScope, 'leg')
  })
})
