/**
 * @test-meta
 * title: Agent runtime run planner
 * summary: 主进程 · 智能体：验证控制面将 intent、context、capability、prompt、recovery 组合为单一计划。
 * area: main
 */
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { agentRunPlanComposer } from '@velaros/agent-runtime'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import type { ToolCategoryId, ToolDescriptor } from '@velaros/core/types'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..')

function descriptor(name: string, categoryId: ToolCategoryId): ToolDescriptor {
  return {
    name,
    description: `${name} description`,
    permissions: [],
    categoryId,
    systemEnabled: true,
  }
}

function user(content: string): ModelMessage {
  return { role: 'user', content }
}

test('control-plane keeps planner modules consolidated by execution phase', () => {
  const controlPlaneDir = resolve(RootDir, 'packages/agent-runtime/src/agent/control-plane')
  const plannerFiles = readdirSync(controlPlaneDir)
    .filter((file) => file.endsWith('Planner.ts'))
    .sort()

  assert.deepEqual(plannerFiles, [
    'AgentRunPlanner.ts',
    'CapabilityRunPlanner.ts',
    'RuntimeRunPlanner.ts',
  ])
})

test('buildAgentRunPlan composes a workspace discovery run plan', () => {
  const toolSpaceTools = [
    'tool_reflect',
    'tool_map',
    'tool_find',
    'tool_page',
    'tool_read',
    'tool_replace',
  ]
  const plan = agentRunPlanComposer.build({
    turn: 1,
    // 模糊意图触发强制发现，同时仍预载 workspace-inspect。
    history: [user('我不确定用什么工具读代码，根据当前系统实现判断')],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 200_000,
      runProfile: 'balanced',
      runProfileReason: 'test',
    },
    requestedRunProfile: 'balanced',
    configuredTools: [...toolSpaceTools, WorkspaceKernelToolNames.read],
    roleAllowedTools: [...toolSpaceTools, WorkspaceKernelToolNames.read],
    currentVisibleToolNames: toolSpaceTools,
    enabledToolCategoryIds: ['general'],
    budgetOverrideToolCategoryIds: [],
    budgetOverrideToolNames: [],
    visibleEnabledToolCategories: [
      {
        category: { id: 'general' as ToolCategoryId },
        tools: toolSpaceTools.map((name) => descriptor(name, 'general')),
      },
    ],
    runtimeToolCategories: [
      {
        category: { id: 'general' as ToolCategoryId },
        tools: toolSpaceTools.map((name) => descriptor(name, 'general')),
      },
      {
        category: { id: 'workspace-inspect' as ToolCategoryId },
        tools: [descriptor(WorkspaceKernelToolNames.read, 'workspace-inspect')],
      },
    ],
    allowedToolCategoryIds: ['general', 'workspace-inspect'],
    hasWorkspaceRoot: true,
    toolSchemaChars: Object.fromEntries(
      [...toolSpaceTools, WorkspaceKernelToolNames.read].map((name) => [name, 100])
    ),
    toolUsageScores: {},
  })

  assert.equal(plan.turn, 1)
  assert.equal(plan.intent.requiresWorkspaceRead, true)
  assert.equal(plan.capabilities.forcedToolChoice?.toolName, 'tool_map')
  assert.ok(plan.capabilities.residentToolNames.includes(WorkspaceKernelToolNames.read))
  assert.equal(plan.recovery.ignoredToolChoice.enabled, true)
  assert.ok(plan.prompt.internalReminders.some((reminder) => reminder.phase === 'before-model'))
  assert.ok(plan.ledger.some((entry) => entry.source === 'intent'))
})

test('buildAgentRunPlan records capability page faults in the ledger', () => {
  const plan = agentRunPlanComposer.build({
    turn: 1,
    // 模糊意图请求强制发现，但 tool_map 不在可见集 → 记一条 role-boundary 缺页。
    history: [user('我不确定用什么工具读代码')],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 200_000,
      runProfile: 'balanced',
      runProfileReason: 'test',
    },
    requestedRunProfile: 'balanced',
    configuredTools: [],
    roleAllowedTools: [],
    currentVisibleToolNames: [],
    enabledToolCategoryIds: ['general'],
    budgetOverrideToolCategoryIds: [],
    budgetOverrideToolNames: [],
    visibleEnabledToolCategories: [],
    runtimeToolCategories: [],
    allowedToolCategoryIds: ['general', 'workspace-inspect'],
    hasWorkspaceRoot: true,
    toolSchemaChars: {},
    toolUsageScores: {},
  })

  const capabilityEntry = plan.ledger.find((entry) => entry.source === 'capability')
  assert.deepEqual(capabilityEntry?.details?.pageFaults, [
    {
      toolName: 'tool_map',
      reason: 'role-boundary',
      recoveryHint: 'stop',
    },
  ])
  assert.equal(plan.recovery.missingCapability.action, 'stop')
  assert.ok(
    plan.prompt.internalReminders.some(
      (reminder) =>
        reminder.id === 'capability-page-fault-before-model' &&
        reminder.text.includes('tool_map') &&
        reminder.text.includes('role-boundary')
    )
  )
  const recoveryEntry = plan.ledger.find((entry) => entry.source === 'recovery')
  assert.equal(recoveryEntry?.action, 'missing-capability-stop')
  assert.deepEqual(recoveryEntry?.details?.pageFaults, [
    {
      toolName: 'tool_map',
      reason: 'role-boundary',
      recoveryHint: 'stop',
    },
  ])
})

test('buildAgentRunPlan routes stale workspace evidence recovery', () => {
  const toolSpaceTools = [
    'tool_reflect',
    'tool_map',
    'tool_find',
    'tool_page',
    'tool_read',
    'tool_replace',
  ]
  const plan = agentRunPlanComposer.build({
    turn: 1,
    history: [user('去读代码，根据当前系统实现判断')],
    roleRuntime: {
      providerId: 'openai',
      model: 'gpt-test',
      contextWindow: 200_000,
      runProfile: 'balanced',
      runProfileReason: 'test',
    },
    requestedRunProfile: 'balanced',
    configuredTools: [...toolSpaceTools, WorkspaceKernelToolNames.read],
    roleAllowedTools: [...toolSpaceTools, WorkspaceKernelToolNames.read],
    currentVisibleToolNames: toolSpaceTools,
    enabledToolCategoryIds: ['general', 'workspace-inspect'],
    budgetOverrideToolCategoryIds: [],
    budgetOverrideToolNames: [],
    visibleEnabledToolCategories: [
      {
        category: { id: 'general' as ToolCategoryId },
        tools: toolSpaceTools.map((name) => descriptor(name, 'general')),
      },
      {
        category: { id: 'workspace-inspect' as ToolCategoryId },
        tools: [descriptor(WorkspaceKernelToolNames.read, 'workspace-inspect')],
      },
    ],
    runtimeToolCategories: [
      {
        category: { id: 'general' as ToolCategoryId },
        tools: toolSpaceTools.map((name) => descriptor(name, 'general')),
      },
      {
        category: { id: 'workspace-inspect' as ToolCategoryId },
        tools: [descriptor(WorkspaceKernelToolNames.read, 'workspace-inspect')],
      },
    ],
    allowedToolCategoryIds: ['general', 'workspace-inspect'],
    hasWorkspaceRoot: true,
    toolSchemaChars: Object.fromEntries(
      [...toolSpaceTools, WorkspaceKernelToolNames.read].map((name) => [name, 100])
    ),
    toolUsageScores: {},
    workspaceEvidenceSnapshot: {
      hasWorkspaceInspection: true,
      needsChangeInspection: true,
    },
  })

  assert.equal(plan.recovery.staleEvidence.action, 'reread-workspace')
  assert.ok(
    plan.prompt.internalReminders.some(
      (reminder) =>
        reminder.id === 'stale-workspace-evidence-before-model' &&
        reminder.text.includes('重新读取')
    )
  )
  const recoveryEntry = plan.ledger.find((entry) => entry.action === 'stale-evidence-reread-workspace')
  assert.equal(recoveryEntry?.source, 'recovery')
})
