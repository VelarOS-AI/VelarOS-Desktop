import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { RuntimePromptSnapshot } from '@velaros/agent-runtime'
import { createRuntimePromptSegments,PromptRegistry } from '@velaros/agent-runtime'

function createSnapshot(overrides: Partial<RuntimePromptSnapshot> = {}): RuntimePromptSnapshot {
  return {
    locale: 'zh-CN',
    roleLabel: 'Solo worker',
    workflowType: 'chat',
    developerContext: null,
    browserModeActive: false,
    browserUrl: null,
    browserWorkspaceRoot: null,
    browserIntentHint: null,
    browserAssetSummary: null,
    sessionRoot: '/tmp/session',
    activeWorkspaceRoot: '/tmp/session',
    activeWorkspaceRootSource: 'session',
    visibleRoots: ['[session] /tmp/session'],
    hiddenRootCount: 0,
    toolCategories: ['general', 'browser'],
    toolCapabilityCategories: [
      {
        id: 'general',
        label: '通用能力',
        description: '轻量通用工具。',
        enabled: true,
        requiresExplicitEnable: false,
        tools: [
          {
            name: 'dynamic_reader',
            description: 'Read current runtime data.',
          },
        ],
        hiddenToolCount: 0,
      },
    ],
    requestableToolCapabilityCategories: [
      {
        id: 'office',
        label: '办公文档',
        description: '生成和编辑非代码产物。',
        enabled: false,
        requiresExplicitEnable: true,
        tools: [
          {
            name: 'dynamic_document_writer',
            description: 'Create document artifacts.',
          },
        ],
        hiddenToolCount: 0,
      },
    ],
    systemToolHints: [],
    canRefreshShellEnvironment: true,
    canStartBackgroundCommands: true,
    modifiedCount: 0,
    modifiedCountIsAcknowledged: false,
    verificationStatus: '无',
    canUpdatePlan: true,
    userRequestedPlan: false,
    selectedPromptFeatureLabels: [],
    autoPromptFeatureLabels: [],
    executionPlanPreview: null,
    activeContextArtifacts: [],
    activeContextGovernanceReport: null,
    currentExecutionAdvice: null,
    browserModeProjectActivityCount: null,
    recentToolFailures: [],
    autoMemoryEnabled: true,
    projectExecutionWorkflow: null,
    projectAiRulesPrompt: null,
    stepBudget: null,
    devEnvironmentContext: null,
    workspaceFilesystemTouchHint: null,
    workspaceActiveEditorHint: null,
    ...overrides,
  }
}

test('createRuntimePromptSegments only injects plan maintenance after explicit plan intent', () => {
  const withoutPlanIntent = new PromptRegistry(createRuntimePromptSegments(createSnapshot()))
  const withoutPlanSegment = withoutPlanIntent
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.plan-maintenance')

  assert.equal(withoutPlanSegment, undefined)

  const withPlanIntent = new PromptRegistry(
    createRuntimePromptSegments(createSnapshot({ userRequestedPlan: true }))
  )
  const withPlanSegment = withPlanIntent
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.plan-maintenance')

  assert.ok(withPlanSegment)
  assert.match(withPlanSegment.text, /计划能力/)
  assert.match(withPlanSegment.text, /只有状态实质变化才更新/)
  assert.doesNotMatch(withPlanSegment.text, /不要只为了更新计划单独占一轮/)
})

test('createRuntimePromptSegments injects agent tool execution chain segment', () => {
  const registry = new PromptRegistry(createRuntimePromptSegments(createSnapshot()))

  const capabilityMap = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.tool-capability-map')

  assert.ok(capabilityMap)
  assert.match(capabilityMap.text, /Agent 工具执行链路/)
  assert.match(capabilityMap.text, /view_tool_map/)
  assert.match(capabilityMap.text, /enable_tool_categories/)
  assert.match(capabilityMap.text, /velaros_workspace_read/)
  assert.match(capabilityMap.text, /disable_tool_categories/)
})

test('createRuntimePromptSegments injects selected capability labels from composer menu', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        selectedPromptFeatureLabels: ['Office', 'Browser Use', 'Widget'],
      })
    )
  )

  const capabilityHints = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.selected-capability-hints')

  assert.ok(capabilityHints)
  assert.match(capabilityHints.text, /Office/)
  assert.match(capabilityHints.text, /Browser Use/)
  assert.match(capabilityHints.text, /Widget/)
  assert.match(capabilityHints.text, /view_tool_map/)
  assert.match(capabilityHints.text, /disable_tool_categories/)
  assert.doesNotMatch(capabilityHints.text, /create_word_document/)
})

test('createRuntimePromptSegments injects Office authoring guidance for Word and PowerPoint', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        selectedPromptFeatureLabels: ['Word', 'PowerPoint'],
      })
    )
  )

  const officeGuidance = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.office-authoring-guidance')

  assert.ok(officeGuidance)
  assert.match(officeGuidance.text, /profile=academic-paper/)
  assert.match(officeGuidance.text, /template=modern/)
  assert.match(officeGuidance.text, /chart 元素/)
  assert.match(officeGuidance.text, /ask_user/)
  assert.match(officeGuidance.text, /\.doc → \.docx/)
  assert.match(officeGuidance.text, /preview_office_document/)
})

test('createRuntimePromptSegments injects active context artifacts', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        activeContextArtifacts: [
          {
            id: 'active-plan',
            kind: 'plan',
            scope: 'workspace',
            status: 'active',
            sessionId: 'session-1',
            workspaceRoot: '/repo',
            title: '实现活跃方案',
            content: '步骤：\n1. [running] 写入 active context\n2. [pending] 验证注入',
            sourceMessageId: null,
            metadata: {},
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      })
    )
  )

  const activeContext = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.active-context')

  assert.ok(activeContext)
  assert.match(activeContext.text, /不会随历史压缩丢失/)
  assert.match(activeContext.text, /实现活跃方案/)
  assert.match(activeContext.text, /写入 active context/)
})

test('createRuntimePromptSegments injects active context governance suggestions', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        activeContextGovernanceReport: {
          sessionId: 'session-1',
          generatedAt: 100,
          activeCount: 9,
          completedCount: 1,
          archivedCount: 0,
          maxActiveArtifacts: 8,
          summary: '1 governance suggestion.',
          suggestions: [
            {
              id: 'active-plan:suggest-complete',
              artifactId: 'active-plan',
              kind: 'plan',
              status: 'active',
              title: '完成的计划',
              action: 'suggest-complete',
              severity: 'medium',
              score: 0.86,
              reason: 'Plan content appears complete.',
              ageMs: 100,
              inactiveMs: 50,
            },
          ],
        },
      })
    )
  )

  const governance = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.active-context-governance')

  assert.ok(governance)
  assert.match(governance.text, /不会自动归档/)
  assert.match(governance.text, /suggest-complete/)
  assert.match(governance.text, /完成的计划/)
})

test('createRuntimePromptSegments injects memory segments after verification passes', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory', 'knowledge'],
        verificationStatus: '通过',
      })
    )
  )

  const composition = registry.compose()
  const memoryAutonomy = composition.dynamicParts.find(
    (part) => part.id === 'runtime.memory-autonomy'
  )
  const routing = composition.dynamicParts.find(
    (part) => part.id === 'runtime.memory-knowledge-routing'
  )

  assert.ok(memoryAutonomy)
  assert.match(memoryAutonomy.text, /用户不需要显式说“记住”/)
  assert.match(memoryAutonomy.text, /检索已有记忆/)
  assert.match(memoryAutonomy.text, /合并旧记录/)
  assert.match(memoryAutonomy.text, /不要新建平行重复记忆/)
  assert.ok(routing)
  assert.match(routing.text, /记忆上升为知识/)
  assert.match(routing.text, /对应工作区文档/)
  assert.match(routing.text, /同步知识库/)
  assert.match(routing.text, /先找路线和坑/)
})

test('createRuntimePromptSegments does not inject memory segments before task is verified', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory', 'knowledge'],
        verificationStatus: '无', // 默认初始状态
        modifiedCount: 0,
        stepBudget: null,
      })
    )
  )
  const composition = registry.compose()

  assert.equal(
    composition.dynamicParts.find((part) => part.id === 'runtime.memory-autonomy'),
    undefined
  )
  assert.equal(
    composition.dynamicParts.find((part) => part.id === 'runtime.memory-knowledge-routing'),
    undefined,
    'routing 应与 autonomy 保持一致的触发时机'
  )
})

test('createRuntimePromptSegments injects both memory segments consistently on verification pass', () => {
  const withVerification = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory', 'knowledge'],
        verificationStatus: '通过',
      })
    )
  ).compose()
  const withoutVerification = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory', 'knowledge'],
        verificationStatus: '无',
      })
    )
  ).compose()

  // 通过时两个段同时出现
  assert.ok(withVerification.dynamicParts.find((p) => p.id === 'runtime.memory-autonomy'))
  assert.ok(withVerification.dynamicParts.find((p) => p.id === 'runtime.memory-knowledge-routing'))
  // 未通过时两个段同时不出现
  assert.equal(
    withoutVerification.dynamicParts.find((p) => p.id === 'runtime.memory-autonomy'),
    undefined
  )
  assert.equal(
    withoutVerification.dynamicParts.find((p) => p.id === 'runtime.memory-knowledge-routing'),
    undefined
  )
})

test('createRuntimePromptSegments respects automatic memory opt-out', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory'],
        autoMemoryEnabled: false,
        modifiedCount: 1,
        verificationStatus: '通过',
      })
    )
  )

  const composition = registry.compose()
  const memoryAutonomy = composition.dynamicParts.find(
    (part) => part.id === 'runtime.memory-autonomy'
  )
  const manualOnly = composition.dynamicParts.find(
    (part) => part.id === 'runtime.memory-manual-only'
  )

  assert.equal(memoryAutonomy, undefined)
  assert.ok(manualOnly)
  assert.match(manualOnly.text, /当前禁止主动记忆/)
  assert.match(manualOnly.text, /用户明确要求/)
})

test('createRuntimePromptSegments keeps execution chain segment stable when snapshot overrides requestable tools', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        requestableToolCapabilityCategories: [
          {
            id: 'office',
            label: '办公文档',
            description: '生成和编辑非代码产物。',
            enabled: false,
            requiresExplicitEnable: true,
            tools: [
              {
                name: 'dynamic_pdf_tool',
                description: 'Runtime-provided PDF capability.',
              },
            ],
            hiddenToolCount: 0,
          },
        ],
      })
    )
  )

  const capabilityMap = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.tool-capability-map')

  assert.ok(capabilityMap)
  assert.match(capabilityMap.text, /Agent 工具执行链路/)
  assert.match(capabilityMap.text, /view_tool_map/)
})

test('createRuntimePromptSegments injects browser intent guidance before browser mode', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        browserIntentHint: {
          action: 'enter-site',
          targetUrl: 'https://example.com/',
          reason: '最近用户消息包含 URL 或域名。',
        },
      })
    )
  )

  const composition = registry.compose()
  const browserIntent = composition.dynamicParts.find(
    (part) => part.id === 'runtime.browser-intent'
  )

  assert.ok(browserIntent)
  assert.match(browserIntent.text, /内部浏览器/)
  assert.match(browserIntent.text, /https:\/\/example\.com\//)
  assert.match(browserIntent.text, /不要默认在外部系统浏览器打开/)
})

// 历史上还存在 'open-external' 意图，对应在外部系统浏览器打开 URL；
// 该能力已下线（统一走内部浏览器或 request-browser-plugin），相关测试随之移除。

test('createRuntimePromptSegments asks to load browser capability before internal site entry', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        browserIntentHint: {
          action: 'request-browser-plugin',
          targetUrl: 'https://example.com/',
          reason: '最近用户消息包含 URL 或域名，但浏览器能力尚未加载。',
        },
      })
    )
  )

  const browserIntent = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.browser-intent')

  assert.ok(browserIntent)
  assert.match(browserIntent.text, /申请浏览器能力/)
  assert.match(browserIntent.text, /内部浏览器/)
  assert.doesNotMatch(browserIntent.text, /enable_tool_categories/)
})

test('createRuntimePromptSegments injects current browser workspace assets', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        browserModeActive: true,
        browserUrl: 'https://example.com/',
        browserWorkspaceRoot: '/tmp/session/.velaros-browser/example',
        browserAssetSummary: {
          siteUrl: 'https://example.com/',
          workspaceRoot: '/tmp/session/.velaros-browser/example',
          groups: [
            {
              kind: 'page',
              label: 'page snapshots',
              count: 1,
              paths: ['pages/home.json'],
            },
            {
              kind: 'recipe',
              label: 'recipe skeletons',
              count: 1,
              paths: ['recipes/login-flow.json'],
            },
          ],
        },
      })
    )
  )

  const assets = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.browser-assets')

  assert.ok(assets)
  assert.match(assets.text, /pages\/home\.json/)
  assert.match(assets.text, /recipes\/login-flow\.json/)
  assert.match(assets.text, /预演/)
})

test('createRuntimePromptSegments keeps active browser runtime and intent as separate dynamic segments', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        browserModeActive: true,
        browserUrl: 'https://example.com/products',
        browserWorkspaceRoot: '/tmp/session/.velaros-browser/example',
        browserIntentHint: {
          action: 'use-current-site',
          targetUrl: null,
          reason: '当前已在 browser mode，且用户消息像是在指挥当前网页。',
        },
      })
    )
  )

  const segmentIds = registry.compose().dynamicParts.map((part) => part.id)

  assert.ok(segmentIds.includes('runtime.browser-intent'))
  assert.ok(segmentIds.includes('runtime.browser'))
})

test('createRuntimePromptSegments injects only confirmed system tool hints', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        systemToolHints: [
          {
            toolId: 'ripgrep',
            label: 'ripgrep (rg)',
            commands: ['rg'],
            availableCommand: 'rg',
            path: '/opt/homebrew/bin/rg',
            prompt: '代码和文件内容搜索优先使用 rg。',
          },
        ],
      })
    )
  )

  const systemTools = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.system-tools')

  assert.ok(systemTools)
  assert.match(systemTools.text, /rg/)
  assert.match(systemTools.text, /不要默认假设可用/)
})

test('createRuntimePromptSegments asks for user interaction after repeated tool failures', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        recentToolFailures: ['run_command: Error: rg not found', 'run_command: success false'],
      })
    )
  )

  const recovery = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.interaction-recovery')

  assert.ok(recovery)
  assert.match(recovery.text, /请求补充信息/)
  assert.match(recovery.text, /不要在同一失败路径继续空转/)
})

test('createRuntimePromptSegments injects coding-session when edits exist', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'workspace-inspect', 'workspace-edit'],
        sessionRoot: '/tmp/session',
        activeWorkspaceRoot: '/tmp/project',
        activeWorkspaceRootSource: 'user',
        modifiedCount: 2,
        verificationStatus: '通过',
      })
    )
  )
  const composition = registry.compose()
  const coding = composition.dynamicParts.find((part) => part.id === 'runtime.coding-session')

  assert.ok(coding)
  assert.match(coding.text, /不要重复运行相同验证/)
})

test('createRuntimePromptSegments injects agent execution chain for coding workspace sessions', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        workflowType: 'coding-task',
        toolCategories: ['general', 'workspace-inspect', 'workspace-edit'],
        sessionRoot: '/tmp/session',
        activeWorkspaceRoot: '/tmp/project',
        activeWorkspaceRootSource: 'user',
      })
    )
  )
  const chain = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.tool-capability-map')

  assert.ok(chain)
  assert.match(chain.text, /Agent 工具执行链路/)
  assert.match(chain.text, /disable_tool_categories/)
  assert.match(chain.text, /velaros_workspace_apply_edit/)
})

test('createRuntimePromptSegments injects project and self-iteration workflows when available', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        developerContext: 'self-iteration-workbench',
        projectExecutionWorkflow: [
          '当前项目执行流程：',
          '- 项目：VelarOS Desktop（/repo）',
          '- 推荐验证入口：check: bun run check',
        ].join('\n'),
      })
    )
  )
  const composition = registry.compose()
  const projectWorkflow = composition.dynamicParts.find(
    (part) => part.id === 'runtime.project-execution-workflow'
  )
  const selfIterationWorkflow = composition.dynamicParts.find(
    (part) => part.id === 'runtime.self-iteration-workflow'
  )

  assert.ok(projectWorkflow)
  assert.match(projectWorkflow.text, /VelarOS Desktop/)
  assert.match(projectWorkflow.text, /bun run check/)
  assert.ok(selfIterationWorkflow)
  assert.match(selfIterationWorkflow.text, /自我迭代工作台流程/)
  assert.match(selfIterationWorkflow.text, /分身运行目标/)
  assert.match(selfIterationWorkflow.text, /人工批准/)
})

test('createRuntimePromptSegments omits legacy execution-workflow segment', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'browser', 'system-control'],
      })
    )
  )
  const workflow = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.execution-workflow')

  assert.equal(workflow, undefined)
  assert.ok(
    registry.compose().dynamicParts.some((part) => part.id === 'runtime.tool-capability-map')
  )
})

test('createRuntimePromptSegments omits runtime.tools segment entirely', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'workspace-inspect', 'workspace-edit'],
        canRefreshShellEnvironment: true,
        canStartBackgroundCommands: true,
      })
    )
  )
  const toolsSegment = registry.compose().dynamicParts.find((part) => part.id === 'runtime.tools')

  assert.equal(toolsSegment, undefined)
})

test('createRuntimePromptSegments omits action-only segments for pure chat sessions', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory'],
        modifiedCount: 0,
      })
    )
  )
  const ids = registry.compose().dynamicParts.map((part) => part.id)

  assert.equal(ids.includes('runtime.workspace-roots'), false)
  assert.equal(ids.includes('runtime.file-placement'), false)
  assert.equal(ids.includes('runtime.execution-workflow'), false)
  assert.equal(ids.includes('runtime.tool-capability-map'), true)
  assert.equal(ids.includes('runtime.coding-session'), false)
  assert.equal(ids.includes('runtime.turn-throughput'), false)
})

test('createRuntimePromptSegments injects workspace context when a user project is active', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'workspace-inspect', 'workspace-edit'],
        sessionRoot: '/tmp/session',
        activeWorkspaceRoot: '/tmp/project',
        activeWorkspaceRootSource: 'user',
        modifiedCount: 1,
      })
    )
  )
  const ids = registry.compose().dynamicParts.map((part) => part.id)

  assert.ok(ids.includes('runtime.workspace-roots'))
  assert.ok(ids.includes('runtime.file-placement'))
  assert.ok(ids.includes('runtime.tool-capability-map'))
})

test('createRuntimePromptSegments omits workspace-roots when active workspace is the session itself', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'workspace-inspect', 'workspace-edit'],
        sessionRoot: '/tmp/session',
        activeWorkspaceRoot: '/tmp/session',
        activeWorkspaceRootSource: 'session',
      })
    )
  )
  const workspaceRoots = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.workspace-roots')

  assert.equal(workspaceRoots, undefined)
})

test('createRuntimePromptSegments workspace-roots includes active workspace path and type', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'workspace-inspect'],
        sessionRoot: '/tmp/session',
        activeWorkspaceRoot: '/Users/mac/projects/my-app',
        activeWorkspaceRootSource: 'user',
        visibleRoots: ['[user] /Users/mac/projects/my-app', '[session] /tmp/session'],
      })
    )
  )
  const workspaceRoots = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.workspace-roots')

  assert.ok(workspaceRoots)
  assert.match(workspaceRoots.text, /\/Users\/mac\/projects\/my-app/)
  assert.match(workspaceRoots.text, /user/)
  // session 工区路径不应重复呈现
  assert.doesNotMatch(workspaceRoots.text, /session 工区可通过/)
})

test('createRuntimePromptSegments omits workspace-roots for general-only tools or session-only workspace', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general'],
        activeWorkspaceRoot: '/tmp/project',
      })
    )
  )
  const workspaceRoots = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.workspace-roots')

  assert.equal(workspaceRoots, undefined)
})

test('createRuntimePromptSegments injects coding-session when files are modified with workspace-edit', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'workspace-edit'],
        modifiedCount: 1,
      })
    )
  )
  const codingSession = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.coding-session')

  assert.ok(codingSession)
  assert.match(codingSession.text, /编码状态：已修改文件 1 个/)
})

test('createRuntimePromptSegments injects coding-session when files are modified even without workspace-edit', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general'],
        modifiedCount: 3,
      })
    )
  )
  const codingSession = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.coding-session')

  assert.ok(codingSession)
  assert.match(codingSession.text, /已修改文件 3 个/)
})

test('createRuntimePromptSegments omits coding-session and throughput for pure chat with no edits', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory', 'knowledge'],
        modifiedCount: 0,
      })
    )
  )
  const composition = registry.compose()

  assert.equal(
    composition.dynamicParts.find((part) => part.id === 'runtime.coding-session'),
    undefined
  )
  assert.equal(
    composition.dynamicParts.find((part) => part.id === 'runtime.turn-throughput'),
    undefined
  )
})

test('createRuntimePromptSegments session segment contains only language instruction', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general'],
        locale: 'zh-CN',
      })
    )
  )
  const session = registry.compose().dynamicParts.find((part) => part.id === 'runtime.session')

  assert.ok(session)
  assert.match(session.text, /zh-CN/)
  // 不应包含语言标签、路径、角色、工作区信息
  assert.doesNotMatch(session.text, /当前界面语言/)
  assert.doesNotMatch(session.text, /session 工区/)
  assert.doesNotMatch(session.text, /当前角色/)
  assert.doesNotMatch(session.text, /工作区/)
})
