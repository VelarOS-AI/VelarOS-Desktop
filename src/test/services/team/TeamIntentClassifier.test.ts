/**
 * @test-meta
 * title: 团队意图分类器
 * summary: 服务 · 团队：验证团队意图分类器的核心行为与回归场景。
 * area: services
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { IntentClassifier } from '@velaros/agent-runtime'

test('IntentClassifier marks website workspace comparison as browser architecture work', () => {
  const intent = new IntentClassifier().classify(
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

test('IntentClassifier marks page-only tasks as browser work without forcing coding', () => {
  const intent = new IntentClassifier().classify(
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

test('IntentClassifier routes office artifact requests to system execution', () => {
  const intent = new IntentClassifier().classify(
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

test('IntentClassifier treats workflow analysis as architecture work', () => {
  const intent = new IntentClassifier().classify(
    [
      {
        role: 'user',
        content: '分析一下当前系统的 work flow 有没有不合理的地方',
      },
    ] satisfies ModelMessage[],
    { hasWorkspaceRoot: true }
  )

  assert.equal(intent.workflowType, 'architecture-task')
  assert.equal(intent.expectedArtifact, 'plan')
})

test('IntentClassifier routes terse workspace fixes to coding', () => {
  const intent = new IntentClassifier().classify(
    [
      {
        role: 'user',
        content: '修复',
      },
    ] satisfies ModelMessage[],
    { hasWorkspaceRoot: true }
  )

  assert.equal(intent.workflowType, 'coding-task')
  assert.equal(intent.expectedArtifact, 'code-change')
})

test('IntentClassifier keeps code fixes ahead of incidental run verbs', () => {
  const intent = new IntentClassifier().classify(
    [
      {
        role: 'user',
        content: '修复 typecheck 报错并运行测试',
      },
    ] satisfies ModelMessage[],
    { hasWorkspaceRoot: true }
  )

  assert.equal(intent.workflowType, 'coding-task')
  assert.equal(intent.requiresApproval, false)
})

test('IntentClassifier avoids substring matches for short format tokens', () => {
  const intent = new IntentClassifier().classify(
    [
      {
        role: 'user',
        content: '解释一下 context window 是什么意思',
      },
    ] satisfies ModelMessage[],
    { hasWorkspaceRoot: false }
  )

  assert.equal(intent.workflowType, 'chat')
  assert.equal(intent.expectedArtifact, 'conversation')
})

test('IntentClassifier marks destructive command requests as high-risk system work', () => {
  const intent = new IntentClassifier().classify(
    [
      {
        role: 'user',
        content: '在终端执行 rm -rf .data 清空本地缓存',
      },
    ] satisfies ModelMessage[],
    { hasWorkspaceRoot: true }
  )

  assert.equal(intent.workflowType, 'system-task')
  assert.equal(intent.riskLevel, 'high')
  assert.equal(intent.requiresApproval, true)
})
