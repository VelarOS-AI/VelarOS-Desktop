/**
 * @test-meta
 * title: 运行时提醒调度
 * summary: 主进程 · 智能体：验证运行时提醒调度的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { RuntimeReminderInput } from '@velaros/agent-runtime'
import { RuntimeReminderScheduler } from '@velaros/agent-runtime'

import type { CodingSessionSnapshot } from '../../../../main/tools/ToolTypes'

function buildSnapshot(overrides: Partial<CodingSessionSnapshot> = {}): CodingSessionSnapshot {
  return {
    modifiedPaths: [],
    hasWorkspaceEdits: false,
    hasWorkspaceInspection: false,
    needsChangeInspection: false,
    needsVerificationCommand: false,
    reminderIssuedForCurrentEdits: false,
    verificationReminderIssuedForCurrentEdits: false,
    latestVerificationStatus: null,
    activeVerificationFailure: null,
    ...overrides,
  }
}

function buildInput(args: {
  snapshot: CodingSessionSnapshot
  editVersion?: number
}): RuntimeReminderInput {
  return {
    toolContext: null as any,
    snapshot: args.snapshot,
    editVersion: args.editVersion ?? 0,
    capabilityToolNames: () => [],
  }
}

test('RuntimeReminderScheduler picks highest priority matching producer', () => {
  const scheduler = new RuntimeReminderScheduler([
    {
      id: 'low',
      triggers: ['finishing'],
      priority: 500,
      scope: 'always',
      when: () => true,
      render: () => 'low priority text',
    },
    {
      id: 'high',
      triggers: ['finishing'],
      priority: 100,
      scope: 'always',
      when: () => true,
      render: () => 'high priority text',
    },
  ])

  const text = scheduler.consume('finishing', buildInput({ snapshot: buildSnapshot() }))
  assert.equal(text?.text, 'high priority text')
})

test('RuntimeReminderScheduler honors per-edit-version scope', () => {
  const scheduler = new RuntimeReminderScheduler([
    {
      id: 'edit-bound',
      triggers: ['finishing'],
      priority: 100,
      scope: 'per-edit-version',
      when: () => true,
      render: () => 'edit bound text',
    },
  ])

  const inputAtV1 = buildInput({ snapshot: buildSnapshot(), editVersion: 1 })

  assert.equal(scheduler.consume('finishing', inputAtV1)?.text, 'edit bound text')
  // 同一 editVersion 不再发送。
  assert.equal(scheduler.consume('finishing', inputAtV1), null)

  // 新 editVersion 重新允许触发。
  const inputAtV2 = buildInput({ snapshot: buildSnapshot(), editVersion: 2 })
  assert.equal(scheduler.consume('finishing', inputAtV2)?.text, 'edit bound text')
})

test('RuntimeReminderScheduler skips producers when predicate is false', () => {
  const scheduler = new RuntimeReminderScheduler([
    {
      id: 'gated',
      triggers: ['finishing'],
      priority: 100,
      scope: 'always',
      when: ({ snapshot }) => snapshot.hasWorkspaceEdits,
      render: () => 'gated text',
    },
  ])

  assert.equal(
    scheduler.consume(
      'finishing',
      buildInput({ snapshot: buildSnapshot({ hasWorkspaceEdits: false }) })
    ),
    null
  )

  assert.equal(
    scheduler.consume(
      'finishing',
      buildInput({ snapshot: buildSnapshot({ hasWorkspaceEdits: true }) })
    )?.text,
    'gated text'
  )
})

test('RuntimeReminderScheduler.peek does not mark issued', () => {
  const scheduler = new RuntimeReminderScheduler([
    {
      id: 'edit-bound',
      triggers: ['finishing'],
      priority: 100,
      scope: 'per-edit-version',
      when: () => true,
      render: () => 'peek text',
    },
  ])

  const input = buildInput({ snapshot: buildSnapshot(), editVersion: 1 })

  assert.equal(scheduler.peek('finishing', input), 'peek text')
  assert.equal(scheduler.peek('finishing', input), 'peek text') // 仍可见
  assert.equal(scheduler.consume('finishing', input)?.text, 'peek text')
  assert.equal(scheduler.consume('finishing', input), null) // consume 之后才标记
})

test('RuntimeReminderScheduler.consumeProducer targets a specific producer', () => {
  const scheduler = new RuntimeReminderScheduler([
    {
      id: 'urgent',
      triggers: ['finishing', 'post-tool', 'verification-failed'],
      priority: 100,
      scope: 'per-edit-version',
      when: () => true,
      render: () => 'urgent text',
    },
    {
      id: 'normal',
      triggers: ['finishing'],
      priority: 500,
      scope: 'per-edit-version',
      when: () => true,
      render: () => 'normal text',
    },
  ])

  const input = buildInput({ snapshot: buildSnapshot(), editVersion: 1 })

  // 显式拿 normal，即使 urgent 优先级更高也能定向消费。
  assert.equal(scheduler.consumeProducer('normal', input), 'normal text')
  // urgent 仍未被消费。
  assert.equal(scheduler.consume('finishing', input)?.text, 'urgent text')
})
