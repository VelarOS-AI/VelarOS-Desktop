import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@velaros-ai/core/constants/workspaceSpaces'

import { resolveAgentContextPhase } from '../../../../packages/agent-runtime/src/agent/ContextPhase'
import { refreshSoloCodingSignalsForTurn } from '../../../../packages/agent-runtime/src/agent/SoloCodingSignalsRefresher'
import { filterToolsForContextPhase } from '../../../../packages/agent-runtime/src/agent/SoloRunPlanPreparer'

const newUserHistory = [{ role: 'user', content: '帮我看一下当前项目' }] as const

void describe('agent context phase', () => {
  void test('uses bootstrap only for the first request of a new interactive task', () => {
    assert.deepEqual(resolveAgentContextPhase({ turn: 1, history: [...newUserHistory] }), {
      phase: 'bootstrap',
      reason: 'initial-interactive-request',
    })

    assert.deepEqual(resolveAgentContextPhase({ turn: 2, history: [...newUserHistory] }), {
      phase: 'operational',
      reason: 'continued-provider-loop',
    })
  })

  void test('starts operational when execution context is already explicit', () => {
    const cases = [
      {
        input: { turn: 1, history: [...newUserHistory], goalMode: true },
        reason: 'goal-mode',
      },
      {
        input: { turn: 1, history: [...newUserHistory], selectedSkillIds: ['office'] },
        reason: 'selected-skill',
      },
      {
        input: { turn: 1, history: [...newUserHistory], promptFeatures: ['widget'] },
        reason: 'selected-capability',
      },
      {
        input: { turn: 1, history: [...newUserHistory], agentSurfaceId: 'scheduled-task' },
        reason: 'scheduled-task',
      },
      {
        input: { turn: 1, history: [...newUserHistory], unattended: true },
        reason: 'unattended-execution',
      },
      {
        input: {
          turn: 1,
          history: [
            { role: 'user', content: '上一条' },
            { role: 'assistant', content: '上一条回复' },
            { role: 'user', content: '继续' },
          ],
        },
        reason: 'existing-conversation-history',
      },
    ] as const

    for (const entry of cases) {
      assert.deepEqual(resolveAgentContextPhase(entry.input), {
        phase: 'operational',
        reason: entry.reason,
      })
    }
  })
})

void describe('bootstrap tool surface', () => {
  const allTools = [
    'tool_map',
    'update_plan',
    'ask_user',
    'show_user_action_cards',
    'get_system_overview',
    'ws_list_files',
    'ws_search',
    'ws_read',
    'ws_write',
    'enter_browser_site',
    'browser_get_page_state',
    'browser_inspect_page',
    'run_command',
  ]

  void test('keeps only the current workspace read and orientation tools', () => {
    assert.deepEqual(
      filterToolsForContextPhase({
        tools: allTools,
        contextPhase: 'bootstrap',
        activeWorkspaceSpace: WorkspaceSpaceKind.System,
      }),
      ['tool_map', 'update_plan', 'ask_user', 'show_user_action_cards', 'get_system_overview']
    )

    assert.deepEqual(
      filterToolsForContextPhase({
        tools: allTools,
        contextPhase: 'bootstrap',
        activeWorkspaceSpace: WorkspaceSpaceKind.Project,
      }),
      [
        'tool_map',
        'update_plan',
        'ask_user',
        'show_user_action_cards',
        'ws_list_files',
        'ws_search',
        'ws_read',
      ]
    )

    assert.deepEqual(
      filterToolsForContextPhase({
        tools: allTools,
        contextPhase: 'bootstrap',
        activeWorkspaceSpace: WorkspaceSpaceKind.Browser,
      }),
      [
        'tool_map',
        'update_plan',
        'ask_user',
        'show_user_action_cards',
        'enter_browser_site',
        'browser_get_page_state',
        'browser_inspect_page',
      ]
    )
  })

  void test('does not filter the operational tool surface', () => {
    assert.deepEqual(
      filterToolsForContextPhase({
        tools: allTools,
        contextPhase: 'operational',
        activeWorkspaceSpace: WorkspaceSpaceKind.Project,
      }),
      allTools
    )
  })
})

void describe('bootstrap coding context deferral', () => {
  void test('hydrates coding signals when a bootstrap tool result enters turn two', async () => {
    let refreshCount = 0
    const signals = { marker: 'hydrated' }
    const result = await refreshSoloCodingSignalsForTurn({
      currentSignals: null,
      turn: 2,
      history: [...newUserHistory],
      refreshCodingSignals: async () => {
        refreshCount += 1
        return signals
      },
      events: { emitRuntime: () => undefined },
      log: { info: () => undefined, warn: () => undefined },
    })

    assert.equal(refreshCount, 1)
    assert.equal(result, signals)
  })

  void test('does not repeat hydration when signals are already present', async () => {
    let refreshCount = 0
    const signals = { marker: 'existing' }
    const result = await refreshSoloCodingSignalsForTurn({
      currentSignals: signals,
      turn: 2,
      history: [...newUserHistory],
      refreshCodingSignals: async () => {
        refreshCount += 1
        return { marker: 'unexpected' }
      },
      events: { emitRuntime: () => undefined },
      log: { info: () => undefined, warn: () => undefined },
    })

    assert.equal(refreshCount, 0)
    assert.equal(result, signals)
  })
})
