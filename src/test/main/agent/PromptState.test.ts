/**
 * @test-meta
 * title: 提示词状态
 * summary: 主进程 · 智能体：验证提示词状态的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  PromptRegistry,
  PromptStateBuilder,
  ToolCategoryDefinitions,
} from '@velaros/agent-runtime'

function createToolCategoryOverview(
  categoryId: keyof typeof ToolCategoryDefinitions,
  toolNames: string[]
) {
  return {
    category: ToolCategoryDefinitions[categoryId],
    enabled: true,
    tools: toolNames.map((name) => ({
      name,
      description: `${name} description`,
      permissions: [],
      capabilities: {},
      categoryId,
      systemEnabled: true,
      registrationStatus: 'active',
    })),
  }
}

const fakeWorkspaceAgentSignals = {
  consumeHintsForAgentTurn: () => ({
    workspaceFilesystemTouchHint: null,
    workspaceActiveEditorHint: null,
  }),
} as unknown as ConstructorParameters<typeof PromptStateBuilder>[0]

test('PromptStateBuilder filters prompts through exposed tools and keeps tiny minimal', async () => {
  const builder = new PromptStateBuilder(fakeWorkspaceAgentSignals)
  const result = await builder.build({
    messages: [],
    roleResolution: {
      id: 'chat',
      label: 'Chat',
      workflowType: 'chat',
      allowedTools: ['tool_map', 'tool_reflect'],
    },
      toolContext: {
        locale: 'zh-CN',
        sessionId: 'session-test',
        browserControlMode: 'code-first',
        getEnabledToolCategories: () => ['general', 'memory'],
      listToolCategories: (scope: string) =>
        scope === 'enabled'
          ? [
              createToolCategoryOverview('general', [
                'tool_map',
                'tool_reflect',
              ]),
              createToolCategoryOverview('memory', ['search_memories', 'save_memory']),
            ]
          : [
              createToolCategoryOverview('general', [
                'tool_map',
                'tool_reflect',
              ]),
              createToolCategoryOverview('memory', ['search_memories', 'save_memory']),
            ],
      isBrowserModeActive: () => false,
      codingSession: {
        getSnapshot: () => ({
          latestVerificationStatus: null,
          modifiedPaths: [],
          reminderIssuedForCurrentEdits: false,
        }),
        hasToolCategoryAccess: () => true,
        isMemoryAutonomyEnabled: () => true,
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'memory'],
        getToolSurfaceProfile: () => 'guided',
        getRunProfile: () => 'tiny',
      },
      system: {
        getOverview: () => ({
          activeWorkspaceRoot: '/tmp/session',
          workspaceRoots: [{ path: '/tmp/session', source: 'session', active: true }],
        }),
        canRefreshShellEnvironment: () => true,
        canStartBackgroundCommands: () => true,
      },
      browser: {
        getContext: () => null,
        listFiles: async () => [],
      },
      execution: {
        getCurrentPlan: () => [],
        getCurrentExecutionAdvice: () => null,
      },
      activeContext: {
        listActiveContextArtifacts: async () => [],
        assessActiveContextGovernance: async () => ({
          sessionId: 'session-test',
          generatedAt: 0,
          activeCount: 0,
          completedCount: 0,
          archivedCount: 0,
          maxActiveArtifacts: 0,
          suggestions: [],
          summary: null,
        }),
      },
    } as any,
    runProfile: 'tiny',
  })

  const composition = new PromptRegistry(result.segments).compose()
  const ids = composition.dynamicParts.map((part) => part.id)

  assert.equal(ids.includes('runtime.tool-capability-map'), false)
  assert.equal(ids.includes('runtime.memory-autonomy'), false)
  assert.equal(ids.includes('runtime.memory-manual-only'), false)
})

test('PromptStateBuilder treats truncated tool results as recent evidence gaps', async () => {
  const builder = new PromptStateBuilder(fakeWorkspaceAgentSignals)
  const result = await builder.build({
    messages: [
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'tool-1',
            toolName: 'run_command',
            output: {
              type: 'text',
              value: '{"success":true,"truncated":true,"stdout":"first partial output"}',
            },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'tool-2',
            toolName: 'velaros_workspace_read',
            output: {
              type: 'text',
              value: '{"truncated":true,"hasMore":true,"content":"second partial output"}',
            },
          },
        ],
      },
    ],
    roleResolution: {
      id: 'coder',
      label: 'Coder',
      workflowType: 'coding-task',
      allowedTools: ['tool_map', 'run_command', 'velaros_workspace_read'],
    },
    toolContext: {
      locale: 'zh-CN',
      sessionId: 'session-test',
      browserControlMode: 'code-first',
      getEnabledToolCategories: () => ['general', 'workspace-inspect'],
      listToolCategories: (scope: string) =>
        scope === 'enabled'
          ? [
              createToolCategoryOverview('general', ['tool_map', 'run_command']),
              createToolCategoryOverview('workspace-inspect', ['velaros_workspace_read']),
            ]
          : [
              createToolCategoryOverview('general', ['tool_map', 'run_command']),
              createToolCategoryOverview('workspace-inspect', ['velaros_workspace_read']),
            ],
      isBrowserModeActive: () => false,
      codingSession: {
        getSnapshot: () => ({
          latestVerificationStatus: null,
          modifiedPaths: [],
          reminderIssuedForCurrentEdits: false,
        }),
        hasToolCategoryAccess: () => true,
        isMemoryAutonomyEnabled: () => false,
        getEnabledPromptFeatures: () => [],
        getEnabledToolCategories: () => ['general', 'workspace-inspect'],
        getToolSurfaceProfile: () => 'guided',
        getRunProfile: () => 'balanced',
      },
      system: {
        getOverview: () => ({
          activeWorkspaceRoot: '/tmp/project',
          workspaceRoots: [{ path: '/tmp/project', source: 'user', active: true }],
        }),
        canRefreshShellEnvironment: () => true,
        canStartBackgroundCommands: () => true,
      },
      browser: {
        getContext: () => null,
        listFiles: async () => [],
      },
      execution: {
        getCurrentPlan: () => [],
        getCurrentExecutionAdvice: () => null,
      },
      activeContext: {
        listActiveContextArtifacts: async () => [],
        assessActiveContextGovernance: async () => ({
          sessionId: 'session-test',
          generatedAt: 0,
          activeCount: 0,
          completedCount: 0,
          archivedCount: 0,
          maxActiveArtifacts: 0,
          suggestions: [],
          summary: null,
        }),
      },
    } as any,
    runProfile: 'balanced',
  })

  assert.equal(result.facts.hasRecentToolFailures, true)
})
