import assert from 'node:assert/strict'
import test from 'node:test'
import { PromptRegistry, createRuntimePromptSegments } from '../../../../main/agent/prompts'
import type { RuntimePromptSnapshot } from '../../../../main/agent/prompts'

function createSnapshot(overrides: Partial<RuntimePromptSnapshot> = {}): RuntimePromptSnapshot {
  return {
    locale: 'zh-CN',
    roleLabel: 'Solo worker',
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
    systemToolHints: [],
    canRefreshShellEnvironment: true,
    canStartBackgroundCommands: true,
    modifiedCount: 0,
    verificationStatus: '无',
    canUpdatePlan: true,
    userRequestedPlan: false,
    selectedPromptFeatures: [],
    autoPromptFeatures: [],
    executionPlanPreview: null,
    currentExecutionAdvice: null,
    recentToolFailures: [],
    autoMemoryEnabled: true,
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
  assert.match(withPlanSegment.text, /update_plan/)
  assert.match(withPlanSegment.text, /单独调用 update_plan 并写入/)
  assert.doesNotMatch(withPlanSegment.text, /不要只为了更新计划单独占一轮/)
})

test('createRuntimePromptSegments injects selected capability hints from composer menu', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        selectedPromptFeatures: ['office', 'browser', 'widget'],
      })
    )
  )

  const capabilityHints = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.selected-capability-hints')

  assert.ok(capabilityHints)
  assert.match(capabilityHints.text, /create_word_document/)
  assert.match(capabilityHints.text, /convert_word_to_pdf/)
  assert.match(capabilityHints.text, /convert_pdf_to_word/)
  assert.match(capabilityHints.text, /create_latex_pdf/)
  assert.match(capabilityHints.text, /edit_pdf_document/)
  assert.match(capabilityHints.text, /Browser Use/)
  assert.match(capabilityHints.text, /show_widget/)
  assert.match(capabilityHints.text, /具体工具已经直接开放/)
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
  assert.match(memoryAutonomy.text, /search_memories/)
  assert.match(memoryAutonomy.text, /mergeWithMemoryId/)
  assert.match(memoryAutonomy.text, /不要新建平行重复记忆/)
  assert.ok(routing)
  assert.match(routing.text, /记忆上升为知识/)
  assert.match(routing.text, /workspaceRoot/)
  assert.match(routing.text, /sync_knowledge_workspace/)
  assert.match(routing.text, /先 memory 找路线和坑，再 knowledge/)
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
  assert.match(manualOnly.text, /禁止模型主动记忆/)
  assert.match(manualOnly.text, /用户明确要求/)
})

test('createRuntimePromptSegments injects granular Office capability hints', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        selectedPromptFeatures: ['office-document', 'office-pdf-convert', 'office-latex-pdf'],
      })
    )
  )

  const capabilityHints = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.selected-capability-hints')

  assert.ok(capabilityHints)
  assert.match(capabilityHints.text, /create_word_document/)
  assert.match(capabilityHints.text, /convert_word_to_pdf/)
  assert.match(capabilityHints.text, /convert_pdf_to_word/)
  assert.match(capabilityHints.text, /create_latex_pdf/)
  assert.doesNotMatch(capabilityHints.text, /create_spreadsheet/)
  assert.doesNotMatch(capabilityHints.text, /create_presentation/)
  assert.doesNotMatch(capabilityHints.text, /edit_pdf_document/)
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
  assert.match(browserIntent.text, /enter_browser_site/)
  assert.match(browserIntent.text, /https:\/\/example\.com\//)
  assert.match(browserIntent.text, /不要改用 open_url/)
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
  assert.match(browserIntent.text, /open_url/)
  assert.match(browserIntent.text, /不要进入 browser mode/)
})

test('createRuntimePromptSegments asks to load Browser Use before internal site entry', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        browserIntentHint: {
          action: 'request-browser-plugin',
          targetUrl: 'https://example.com/',
          reason: '最近用户消息包含 URL 或域名，但 Browser Use 插件尚未加载。',
        },
      })
    )
  )

  const browserIntent = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.browser-intent')

  assert.ok(browserIntent)
  assert.match(browserIntent.text, /enable_tool_categories/)
  assert.match(browserIntent.text, /promptFeatures/)
  assert.match(browserIntent.text, /browser/)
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
  assert.match(assets.text, /dryRun/)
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
  assert.match(recovery.text, /ask_user/)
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
  assert.match(throughput.text, /edit_file/)
  assert.match(throughput.text, /验证留到最终收尾阶段/)
})
