/**
 * @test-meta
 * title: Agent runtime prompt planner
 * summary: 主进程 · 智能体：验证控制面 prompt planner 汇总 bootstrap、缺页和旧证据提醒。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { promptRunPlanner } from '@velaros/agent-runtime'

test('buildPromptRunPlan records bootstrap page fault and stale evidence reminders', () => {
  const prompt = promptRunPlanner.build({
    runProfile: 'balanced',
    bootstrapReminder: '[系统] bootstrap',
    pageFaults: [
      {
        toolName: 'large_tool',
        categoryId: 'general',
        reason: 'schema-budget',
        recoveryHint: 'page-out-other-tools',
      },
    ],
    recovery: {
      ignoredToolChoice: { enabled: false, maxRetries: 0 },
      contextOverflow: { ladder: [] },
      missingCapability: { action: 'discover' },
      staleEvidence: { action: 'reread-workspace' },
    },
  })

  assert.equal(prompt.runProfile, 'balanced')
  assert.equal(prompt.promptBudget?.profile, 'balanced')
  assert.ok(
    prompt.internalReminders.some(
      (reminder) =>
        reminder.id === 'tool-space-bootstrap-before-model' &&
        reminder.text.includes('bootstrap')
    )
  )
  assert.ok(
    prompt.internalReminders.some(
      (reminder) =>
        reminder.id === 'capability-page-fault-before-model' &&
        reminder.text.includes('large_tool') &&
        reminder.text.includes('tool_replace page-out')
    )
  )
  assert.ok(
    prompt.internalReminders.some(
      (reminder) =>
        reminder.id === 'stale-workspace-evidence-before-model' &&
        reminder.text.includes('重新读取')
    )
  )
})
