import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { PromptRegistry, createRuntimePromptSegments } from '../../../../main/agent/prompts'
import type { RuntimePromptSnapshot } from '../../../../main/agent/prompts'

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
    workspaceDefaultTarget: '当前激活工作区',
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
    currentExecutionAdvice: null,
    browserModeProjectActivityCount: null,
    recentToolFailures: [],
    autoMemoryEnabled: true,
    projectExecutionWorkflow: null,
    stepBudget: null,
    devEnvironmentContext: null,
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

test('createRuntimePromptSegments injects dynamic tool capability map', () => {
  const registry = new PromptRegistry(createRuntimePromptSegments(createSnapshot()))

  const capabilityMap = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.tool-capability-map')

  assert.ok(capabilityMap)
  assert.match(capabilityMap.text, /动态能力地图/)
  assert.match(capabilityMap.text, /dynamic_reader/)
  assert.match(capabilityMap.text, /dynamic_document_writer/)
  assert.match(capabilityMap.text, /稳定提示词不绑定具体工具名/)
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
  assert.match(capabilityHints.text, /动态能力地图/)
  assert.doesNotMatch(capabilityHints.text, /create_word_document/)
})

test('createRuntimePromptSegments injects autonomous memory maintenance when memory tools are enabled', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory', 'knowledge'],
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

test('createRuntimePromptSegments respects automatic memory opt-out', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory'],
        autoMemoryEnabled: false,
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

test('createRuntimePromptSegments uses runtime map for granular capability tools', () => {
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
  assert.match(capabilityMap.text, /dynamic_pdf_tool/)
  assert.doesNotMatch(capabilityMap.text, /create_word_document/)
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
  assert.match(browserIntent.text, /不要.*外部打开/)
})

test('createRuntimePromptSegments injects external browser guidance only for explicit requests', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        browserIntentHint: {
          action: 'open-external',
          targetUrl: 'https://example.com/',
          reason: '最近用户消息明确要求在外部或系统默认浏览器打开 URL。',
        },
      })
    )
  )

  const composition = registry.compose()
  const browserIntent = composition.dynamicParts.find(
    (part) => part.id === 'runtime.browser-intent'
  )

  assert.ok(browserIntent)
  assert.match(browserIntent.text, /外部打开能力/)
  assert.match(browserIntent.text, /不进入浏览器工作区/)
})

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

test('createRuntimePromptSegments encourages batched work and final-only validation', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        modifiedCount: 2,
        verificationStatus: '通过',
      })
    )
  )
  const composition = registry.compose()
  const coding = composition.dynamicParts.find((part) => part.id === 'runtime.coding-session')
  const throughput = composition.dynamicParts.find((part) => part.id === 'runtime.turn-throughput')

  assert.ok(coding)
  assert.match(coding.text, /不要重复运行相同验证/)
  assert.ok(throughput)
  assert.match(throughput.text, /并行发起多个只读/)
  assert.match(throughput.text, /精确范围修改能力/)
  assert.match(throughput.text, /验证留到最终收尾阶段/)
})

test('createRuntimePromptSegments injects a general execution workflow for chat turns', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        workflowType: 'coding-task',
      })
    )
  )
  const workflow = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.execution-workflow')

  assert.ok(workflow)
  assert.match(workflow.text, /通用执行流程/)
  assert.match(workflow.text, /侦察事实/)
  assert.match(workflow.text, /集中验证/)
  assert.match(workflow.text, /代码闭环默认顺序/)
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
