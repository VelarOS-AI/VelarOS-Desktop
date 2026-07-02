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
  shouldInjectHtmlArtifactPromptForTurn,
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
      capabilities: { effectKind: 'plan' as const },
      categoryId,
      systemEnabled: true,
      registrationStatus: 'active' as const,
    })),
  }
}

const fakeWorkspaceAgentSignals = {
  consumeHintsForAgentTurn: () => ({
    workspaceFilesystemTouchHint: null,
    workspaceActiveEditorHint: null,
    workspaceCollaborationHint: null,
  }),
} as unknown as ConstructorParameters<typeof PromptStateBuilder>[0]

test('HTML artifact prompt switch only injects on high-value visible-output turns', () => {
  const enabled = new Set(['html-artifact'] as const)

  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: enabled,
      messages: [{ role: 'user', content: '继续完善一下吧' }] as any,
      workflowType: 'coding-task',
    }),
    false
  )
  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: enabled,
      messages: [{ role: 'user', content: '查一下这个组件在哪里，然后修复一下' }] as any,
      workflowType: 'coding-task',
    }),
    false
  )
  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: enabled,
      messages: [{ role: 'user', content: '修复一下页面布局，不要改后端' }] as any,
      workflowType: 'coding-task',
    }),
    false
  )
  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: enabled,
      messages: [{ role: 'user', content: '继续完善我们的 HTML 流协议包，优化触发点和系统集成' }] as any,
      workflowType: 'coding-task',
    }),
    false
  )
  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: enabled,
      messages: [{ role: 'user', content: '修复 canvas 组件渲染报错' }] as any,
      workflowType: 'coding-task',
    }),
    false
  )
  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: enabled,
      messages: [{ role: 'user', content: '调试 SVG 组件为什么不显示' }] as any,
      workflowType: 'coding-task',
    }),
    false
  )
  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: enabled,
      messages: [
        {
          role: 'user',
          content:
            '你正在执行 HTML Artifact 异步修复收尾请求。\n不要调用工具，不要继续 ReAct，只输出一个修复后的 <artifact> 协议块。',
        },
      ] as any,
      workflowType: 'coding-task',
    }),
    true
  )
  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: enabled,
      messages: [{ role: 'user', content: '最后总结 canvas 组件修复，用可视化报告展示' }] as any,
      workflowType: 'coding-task',
    }),
    true
  )
  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: enabled,
      messages: [{ role: 'user', content: '最后总结一下本次实现，用可视化报告展示' }] as any,
      workflowType: 'coding-task',
    }),
    true
  )
  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: enabled,
      messages: [
        { role: 'user', content: '最后总结一下本次实现，用可视化报告展示' },
        {
          role: 'tool',
          content: [
            {
              type: 'tool-result',
              toolCallId: 'tool-1',
              toolName: 'run_command',
              output: { type: 'text', value: 'ok' },
            },
          ],
        },
      ] as any,
      workflowType: 'coding-task',
    }),
    false
  )
  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: enabled,
      messages: [{ role: 'user', content: '帮我画一个架构图，展示整个流程' }] as any,
      workflowType: 'chat',
    }),
    true
  )
  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: enabled,
      messages: [{ role: 'user', content: '做一个登录页面原型，直接展示效果' }] as any,
      workflowType: 'chat',
    }),
    true
  )
  assert.equal(
    shouldInjectHtmlArtifactPromptForTurn({
      selectedPromptFeatureSet: new Set(),
      messages: [{ role: 'user', content: '最后总结一下本次实现，用可视化报告展示' }] as any,
      workflowType: 'coding-task',
    }),
    false
  )
})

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
              createToolCategoryOverview('general', ['tool_map', 'tool_reflect']),
              createToolCategoryOverview('memory', ['search_memories', 'save_memory']),
            ]
          : [
              createToolCategoryOverview('general', ['tool_map', 'tool_reflect']),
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
          activeWorkspaceRoot: null,
          workspaceRoots: [],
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

test('PromptStateBuilder reuses prepared tool categories when building runtime prompt state', async () => {
  const builder = new PromptStateBuilder(fakeWorkspaceAgentSignals)
  let categoryListCalls = 0

  const result = await builder.build({
    messages: [],
    roleResolution: {
      id: 'chat',
      label: 'Chat',
      workflowType: 'chat',
      allowedTools: ['tool_map'],
    },
    toolContext: {
      locale: 'zh-CN',
      sessionId: 'session-test',
      browserControlMode: 'code-first',
      getEnabledToolCategories: () => ['general'],
      listToolCategories: () => {
        categoryListCalls += 1
        return [createToolCategoryOverview('memory', ['search_memories'])]
      },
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
        getEnabledToolCategories: () => ['general'],
        getToolSurfaceProfile: () => 'guided',
        getRunProfile: () => 'balanced',
      },
      system: {
        getOverview: () => ({
          activeWorkspaceRoot: null,
          workspaceRoots: [],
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
    preparedToolCategories: {
      enabled: [createToolCategoryOverview('general', ['tool_map', 'tool_reflect'])],
      all: [
        createToolCategoryOverview('general', ['tool_map', 'tool_reflect']),
        createToolCategoryOverview('office', ['create_word_document']),
      ],
    },
    runProfile: 'balanced',
  })

  const composition = new PromptRegistry(result.segments).compose()
  const ids = composition.dynamicParts.map((part) => part.id)

  assert.equal(categoryListCalls, 0)
  assert.equal(ids.includes('runtime.tool-capability-map'), true)
  assert.equal(ids.includes('runtime.memory-autonomy'), false)
})

test('PromptStateBuilder avoids filtering enabled categories when every tool is allowed', async () => {
  const builder = new PromptStateBuilder(fakeWorkspaceAgentSignals)
  const enabledGeneralCategory = createToolCategoryOverview('general', ['tool_map', 'tool_find'])
  let enabledFilterCalls = 0

  Object.defineProperty(enabledGeneralCategory.tools, 'filter', {
    value: () => {
      enabledFilterCalls += 1
      throw new Error('fully allowed enabled tool arrays should not be filtered')
    },
  })

  const result = await builder.build({
    messages: [],
    roleResolution: {
      id: 'chat',
      label: 'Chat',
      workflowType: 'chat',
      allowedTools: ['tool_map', 'tool_find'],
    },
    toolContext: {
      locale: 'zh-CN',
      sessionId: 'session-test',
      browserControlMode: 'code-first',
      getEnabledToolCategories: () => ['general'],
      listToolCategories: () => {
        throw new Error('prepared tool categories should avoid registry scans')
      },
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
        getEnabledToolCategories: () => ['general'],
        getToolSurfaceProfile: () => 'guided',
        getRunProfile: () => 'balanced',
      },
      system: {
        getOverview: () => ({
          activeWorkspaceRoot: null,
          workspaceRoots: [],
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
    preparedToolCategories: {
      enabled: [enabledGeneralCategory],
      all: [enabledGeneralCategory],
    },
    runProfile: 'balanced',
  })

  const composition = new PromptRegistry(result.segments).compose()

  assert.equal(enabledFilterCalls, 0)
  assert.ok(composition.dynamicParts.find((part) => part.id === 'runtime.tool-capability-map'))
})

test('PromptStateBuilder keeps browser user activity out of the dynamic prompt layer', async () => {
  const builder = new PromptStateBuilder(fakeWorkspaceAgentSignals)
  let consumed = false

  const result = await builder.build({
    messages: [],
    roleResolution: {
      id: 'chat',
      label: 'Chat',
      workflowType: 'chat',
      allowedTools: ['enter_browser_site', 'browser_act'],
    },
    toolContext: {
      locale: 'zh-CN',
      sessionId: 'session-test',
      browserControlMode: 'code-first',
      getEnabledToolCategories: () => ['browser'],
      listToolCategories: () => [createToolCategoryOverview('browser', ['enter_browser_site'])],
      isBrowserModeActive: () => true,
      codingSession: {
        getSnapshot: () => ({
          latestVerificationStatus: null,
          modifiedPaths: [],
          reminderIssuedForCurrentEdits: false,
        }),
        hasToolCategoryAccess: () => true,
        hasPromptFeatureAccess: () => true,
        isMemoryAutonomyEnabled: () => true,
        getEnabledPromptFeatures: () => ['browser'],
        getEnabledToolCategories: () => ['browser'],
        getToolSurfaceProfile: () => 'guided',
        getRunProfile: () => 'balanced',
      },
      system: {
        getOverview: () => ({
          activeWorkspaceRoot: null,
          workspaceRoots: [],
        }),
        canRefreshShellEnvironment: () => true,
        canStartBackgroundCommands: () => true,
      },
      browser: {
        getContext: () => ({
          url: 'https://example.com/checkout',
          workspaceRoot: '/tmp/browser-workspace',
        }),
        consumeUserActivitySummary: () => {
          consumed = true
          return {
            startedAt: 10,
            endedAt: 20,
            itemCount: 1,
            items: [
              {
                kind: 'click',
                url: 'https://example.com/checkout',
                occurredAt: 20,
              },
            ],
            text: '用户在浏览器中点击页面（https://example.com/checkout）。',
          }
        },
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
  })

  const composition = new PromptRegistry(result.segments).compose()
  const browserActivitySegment = composition.dynamicParts.find(
    (part) => part.id === 'runtime.browser-user-activity'
  )
  const browserRuntimeSegment = composition.dynamicParts.find(
    (part) => part.id === 'runtime.browser'
  )

  // 用户活动摘要改由 solo loop 每轮开头消费并注入历史，prompt 构建不再触碰，
  // 避免 dynamic system 层逐轮变化打破历史前缀缓存。
  assert.equal(consumed, false)
  assert.equal(browserActivitySegment, undefined)
  // dynamic 层只保留稳定的站点 host，不再暴露逐轮变化的完整 URL。
  assert.match(browserRuntimeSegment?.text ?? '', /example\.com/)
  assert.doesNotMatch(browserRuntimeSegment?.text ?? '', /example\.com\/checkout/)
})

test('PromptStateBuilder derives enabled tool names without flatMap materialization', async () => {
  const builder = new PromptStateBuilder(fakeWorkspaceAgentSignals)
  const originalFilter = (
    builder as unknown as {
      filterToolCategoryOverviewsByAllowedTools: (
        categories: unknown[],
        allowedToolNames: ReadonlySet<string>
      ) => unknown[]
    }
  ).filterToolCategoryOverviewsByAllowedTools
  let flatMapCalls = 0

  ;(
    builder as unknown as {
      filterToolCategoryOverviewsByAllowedTools: (
        categories: unknown[],
        allowedToolNames: ReadonlySet<string>
      ) => unknown[]
    }
  ).filterToolCategoryOverviewsByAllowedTools = function countedFilter(
    categories,
    allowedToolNames
  ) {
    const filtered = originalFilter.call(this, categories, allowedToolNames)
    Object.defineProperty(filtered, 'flatMap', {
      configurable: true,
      value: () => {
        flatMapCalls += 1
        throw new Error('enabled tool names should be collected without flatMap')
      },
    })
    return filtered
  }

  try {
    const result = await builder.build({
      messages: [],
      roleResolution: {
        id: 'chat',
        label: 'Chat',
        workflowType: 'chat',
        allowedTools: ['tool_map', 'tool_find'],
      },
      toolContext: {
        locale: 'zh-CN',
        sessionId: 'session-test',
        browserControlMode: 'code-first',
        getEnabledToolCategories: () => ['general'],
        listToolCategories: () => {
          throw new Error('prepared tool categories should avoid registry scans')
        },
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
          getEnabledToolCategories: () => ['general'],
          getToolSurfaceProfile: () => 'guided',
          getRunProfile: () => 'balanced',
        },
        system: {
          getOverview: () => ({
            activeWorkspaceRoot: null,
            workspaceRoots: [],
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
      preparedToolCategories: {
        enabled: [createToolCategoryOverview('general', ['tool_map', 'tool_find'])],
        all: [createToolCategoryOverview('general', ['tool_map', 'tool_find'])],
      },
      runProfile: 'balanced',
    })

    const composition = new PromptRegistry(result.segments).compose()
    assert.ok(composition.dynamicParts.find((part) => part.id === 'runtime.tool-capability-map'))
  } finally {
    ;(
      builder as unknown as {
        filterToolCategoryOverviewsByAllowedTools: typeof originalFilter
      }
    ).filterToolCategoryOverviewsByAllowedTools = originalFilter
  }

  assert.equal(flatMapCalls, 0)
})

test('PromptStateBuilder skips unused requestable tool descriptions', async () => {
  const builder = new PromptStateBuilder(fakeWorkspaceAgentSignals)
  const enabledGeneralCategory = createToolCategoryOverview('general', ['tool_map'])
  const requestableOfficeCategory = createToolCategoryOverview('office', ['create_word_document'])
  let requestableDescriptionReads = 0

  Object.defineProperty(requestableOfficeCategory.tools[0], 'description', {
    get: () => {
      requestableDescriptionReads += 1
      throw new Error('requestable tool description should not be compacted for prompt state')
    },
  })

  await builder.build({
    messages: [],
    roleResolution: {
      id: 'chat',
      label: 'Chat',
      workflowType: 'chat',
      allowedTools: ['tool_map'],
    },
    toolContext: {
      locale: 'zh-CN',
      sessionId: 'session-test',
      browserControlMode: 'code-first',
      getEnabledToolCategories: () => ['general'],
      listToolCategories: () => {
        throw new Error('prepared tool categories should avoid registry scans')
      },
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
        getEnabledToolCategories: () => ['general'],
        getToolSurfaceProfile: () => 'guided',
        getRunProfile: () => 'balanced',
      },
      system: {
        getOverview: () => ({
          activeWorkspaceRoot: null,
          workspaceRoots: [],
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
    preparedToolCategories: {
      enabled: [enabledGeneralCategory],
      all: [enabledGeneralCategory, requestableOfficeCategory],
    },
    runProfile: 'balanced',
  })

  assert.equal(requestableDescriptionReads, 0)
})

test('PromptStateBuilder counts requestable tools without filtering tool arrays', async () => {
  const builder = new PromptStateBuilder(fakeWorkspaceAgentSignals)
  const enabledGeneralCategory = createToolCategoryOverview('general', ['tool_map'])
  const requestableOfficeCategory = createToolCategoryOverview('office', [
    'create_word_document',
    'edit_pdf_document',
  ])
  let requestableFilterCalls = 0

  Object.defineProperty(requestableOfficeCategory.tools, 'filter', {
    value: () => {
      requestableFilterCalls += 1
      throw new Error('requestable tool arrays should not be filtered for prompt state')
    },
  })

  await builder.build({
    messages: [],
    roleResolution: {
      id: 'chat',
      label: 'Chat',
      workflowType: 'chat',
      allowedTools: ['tool_map'],
    },
    toolContext: {
      locale: 'zh-CN',
      sessionId: 'session-test',
      browserControlMode: 'code-first',
      getEnabledToolCategories: () => ['general'],
      listToolCategories: () => {
        throw new Error('prepared tool categories should avoid registry scans')
      },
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
        getEnabledToolCategories: () => ['general'],
        getToolSurfaceProfile: () => 'guided',
        getRunProfile: () => 'balanced',
      },
      system: {
        getOverview: () => ({
          activeWorkspaceRoot: null,
          workspaceRoots: [],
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
    preparedToolCategories: {
      enabled: [enabledGeneralCategory],
      all: [enabledGeneralCategory, requestableOfficeCategory],
    },
    runProfile: 'balanced',
  })

  assert.equal(requestableFilterCalls, 0)
})

test('PromptStateBuilder exposes non-builtin role skills as tool_read pages', async () => {
  const builder = new PromptStateBuilder(fakeWorkspaceAgentSignals)
  const result = await builder.build({
    messages: [],
    roleResolution: {
      id: 'coder',
      label: 'Coder',
      workflowType: 'coding-task',
      allowedTools: ['tool_map', 'tool_read'],
      skillDescriptors: [
        {
          id: 'builtin:coder',
          label: 'Coder rules',
          description: 'Built-in coder behavior.',
          sourceKind: 'builtin',
          sourceId: 'builtin-role-skills',
          roleIds: ['coder'],
          priority: 0,
        },
        {
          id: 'project:coding-style',
          label: 'Project coding style',
          description: 'Local test and review conventions.',
          sourceKind: 'project',
          sourceId: 'project-skills',
          roleIds: ['coder'],
          priority: 20,
        },
      ],
    },
    toolContext: {
      locale: 'zh-CN',
      sessionId: 'session-test',
      browserControlMode: 'code-first',
      getEnabledToolCategories: () => ['general'],
      listToolCategories: () => [createToolCategoryOverview('general', ['tool_map', 'tool_read'])],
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
        getEnabledToolCategories: () => ['general'],
        getToolSurfaceProfile: () => 'guided',
        getRunProfile: () => 'balanced',
      },
      system: {
        getOverview: () => ({
          activeWorkspaceRoot: null,
          workspaceRoots: [],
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

  const composition = new PromptRegistry(result.segments).compose()
  const skillSegment = composition.dynamicParts.find(
    (part) => part.id === 'runtime.available-skill-pages'
  )

  assert.ok(skillSegment)
  assert.match(skillSegment.text, /可按需读取的技能/)
  assert.match(skillSegment.text, /skill:project:coding-style/)
  assert.match(skillSegment.text, /Local test and review conventions/)
  assert.match(skillSegment.text, /tool_read/)
  assert.doesNotMatch(skillSegment.text, /skill:builtin:coder/)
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
            toolName: 'ws_read',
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
      allowedTools: ['tool_map', 'run_command', 'ws_read'],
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
              createToolCategoryOverview('workspace-inspect', ['ws_read']),
            ]
          : [
              createToolCategoryOverview('general', ['tool_map', 'run_command']),
              createToolCategoryOverview('workspace-inspect', ['ws_read']),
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
          workspaceRoots: [{ path: '/tmp/project', source: 'project', active: true }],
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
