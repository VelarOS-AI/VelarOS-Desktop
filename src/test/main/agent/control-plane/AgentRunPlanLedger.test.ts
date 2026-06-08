/**
 * @test-meta
 * title: Agent runtime control-plane ledger
 * summary: 主进程 · 智能体：验证控制面 ledger 记录稳定 reason 和 details。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { agentRunPlanLedgerComposer, agentRunPlanLedgerFactory } from '@velaros/agent-runtime'

test('createAgentRunPlanLedgerEntry builds stable entries', () => {
  const entry = agentRunPlanLedgerFactory.createEntry({
    source: 'capability',
    action: 'force-discovery',
    reason: 'workspace request requires page-table lookup',
    details: { toolName: 'tool_find' },
  })

  assert.equal(entry.source, 'capability')
  assert.equal(entry.action, 'force-discovery')
  assert.equal(entry.reason, 'workspace request requires page-table lookup')
  assert.deepEqual(entry.details, { toolName: 'tool_find' })
  assert.match(entry.id, /^capability:force-discovery:/)
})

test('buildAgentRunPlanLedger records context capability and recovery decisions', () => {
  const ledger = agentRunPlanLedgerComposer.build({
    intent: {
      latestUserText: '去读代码',
      domains: ['workspace'],
      complexity: 'single-domain',
      confidence: 'high',
      requiresEvidence: true,
      requiresWorkspaceRead: true,
      requiresToolDiscovery: true,
      requiresMutation: false,
      requiresVerification: false,
    },
    context: {
      contextWindow: 200_000,
      usableContextWindow: 180_000,
      zoneAllocation: {} as any,
      toolSchemaCharBudget: 24_000,
      toolSchemaBudgetScale: 1,
      payloadPolicy: 'dedupe-and-reference',
      pressure: 'none',
    },
    capabilities: {
      requestedCategories: ['workspace-inspect'],
      enabledCategories: ['general', 'workspace-inspect'],
      protectedToolNames: [],
      baseAllowedToolNames: ['tool_find'],
      residentToolNames: ['tool_find'],
      droppedToolNames: ['large_tool'],
      pageFaults: [
        {
          toolName: 'large_tool',
          categoryId: 'general',
          reason: 'schema-budget',
          recoveryHint: 'page-out-other-tools',
        },
      ],
      bootstrapState: {},
      forcedToolChoice: { type: 'tool', toolName: 'tool_find' },
    },
    recovery: {
      ignoredToolChoice: {
        enabled: true,
        maxRetries: 1,
        fallbackReminderId: 'tool-space-bootstrap-ignored-tool-choice',
      },
      contextOverflow: { ladder: [] },
      missingCapability: { action: 'discover' },
      staleEvidence: { action: 'reread-workspace' },
    },
    workspaceEvidenceSnapshot: {
      hasWorkspaceInspection: true,
      needsChangeInspection: true,
    },
  })

  assert.ok(ledger.some((entry) => entry.source === 'intent'))
  assert.equal(ledger.find((entry) => entry.source === 'context')?.action, 'allocate-zones')
  assert.equal(
    ledger.find((entry) => entry.source === 'context')?.details?.toolSchemaBudgetScale,
    1
  )
  assert.equal(ledger.find((entry) => entry.source === 'capability')?.action, 'force-discovery')
  assert.equal(
    ledger.find((entry) => entry.action === 'missing-capability-discover')?.source,
    'recovery'
  )
  assert.equal(
    ledger.find((entry) => entry.action === 'stale-evidence-reread-workspace')?.source,
    'recovery'
  )
})
