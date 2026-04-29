import assert from 'node:assert/strict'
import test from 'node:test'
import type { ModelMessage } from 'ai'
import { TeamIntentClassifier } from '../../../main/services/team/TeamIntentClassifier'

test('TeamIntentClassifier marks website workspace comparison as browser architecture work', () => {
  const intent = new TeamIntentClassifier().classify(
    [
      {
        role: 'user',
        content: '对比当前项目和 https://example.com 的工程差异',
      },
    ] satisfies ModelMessage[],
    { hasWorkspaceRoot: true }
  )

  assert.equal(intent.needsBrowser, true)
  assert.equal(intent.workflowType, 'architecture-task')
  assert.equal(intent.needsWorkspace, true)
})

test('TeamIntentClassifier marks page-only tasks as browser work without forcing coding', () => {
  const intent = new TeamIntentClassifier().classify(
    [
      {
        role: 'user',
        content: '看一下这个网页 https://example.com 现在是什么内容',
      },
    ] satisfies ModelMessage[],
    { hasWorkspaceRoot: false }
  )

  assert.equal(intent.needsBrowser, true)
  assert.equal(intent.workflowType, 'chat')
})

test('TeamIntentClassifier routes office artifact requests to system execution', () => {
  const intent = new TeamIntentClassifier().classify(
    [
      {
        role: 'user',
        content: '帮我生成一个季度复盘 PPT',
      },
    ] satisfies ModelMessage[],
    { hasWorkspaceRoot: true }
  )

  assert.equal(intent.workflowType, 'system-task')
  assert.equal(intent.expectedArtifact, 'task-result')
  assert.equal(intent.needsWorkspace, true)
})
