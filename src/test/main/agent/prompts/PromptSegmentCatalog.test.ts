/**
 * @test-meta
 * title: 提示词片段目录
 * summary: 主进程 · 智能体提示词：提示词片段目录的组装、片段与注入规则。
 * area: main
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import {
  createRuntimePromptSegments,
  PromptRegistry,
  type RuntimePromptSnapshot,
} from '@velaros/agent-runtime'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../..')

function createToolSummary(name: string): { name: string; description: string } {
  return {
    name,
    description: `${name} capability.`,
  }
}

function createToolCategorySummary(
  id: string,
  label: string,
  tools: string[]
): RuntimePromptSnapshot['toolCapabilityCategories'][number] {
  return {
    id,
    label,
    description: `${label} tools.`,
    enabled: true,
    toolOsDefaultState: id === 'general' ? 'resident' : 'loadable',
    tools: tools.map(createToolSummary),
    hiddenToolCount: 0,
  }
}

const defaultGeneralToolCategory = createToolCategorySummary('general', '通用能力', [
  'tool_map',
  'tool_replace',
  'tool_reflect',
  'show_user_action_cards',
  'switch_run_profile',
  'list_active_directives',
  'upsert_active_directive',
  'archive_active_directive',
  'recall_context',
])

const workspaceToolCategories = [
  createToolCategorySummary('workspace-inspect', '工作区检索', [
    'ws_status',
    'ws_list_files',
    'ws_search',
    'ws_read',
  ]),
  createToolCategorySummary('workspace-edit', '工作区修改', [
    'ws_prepare_edit',
    'ws_diff',
    'ws_apply_edit',
  ]),
]

function createSnapshot(overrides: Partial<RuntimePromptSnapshot> = {}): RuntimePromptSnapshot {
  return {
    locale: 'zh-CN',
    roleId: 'chat',
    roleLabel: 'Solo worker',
    agentSurfaceId: 'chat',
    workflowType: 'chat',
    thinkingDepth: 'balanced',
    developerContext: null,
    browserModeActive: false,
    browserUrl: null,
    browserWorkspaceRoot: null,
    browserUserActivitySummary: null,
    browserIntentHint: null,
    browserAssetSummary: null,
    activeWorkspaceRoot: null,
    activeWorkspaceRootSource: null,
	    visibleRoots: [],
	    hiddenRootCount: 0,
	    workspaceCrewInstances: [],
	    toolCategories: ['general', 'browser'],
    toolSurfaceProfile: 'guided',
    runProfile: 'balanced',
    toolCapabilityCategories: [defaultGeneralToolCategory],
    requestableToolCapabilityCategories: [
      {
        id: 'office',
        label: '办公文档',
        description: '生成和编辑非代码产物。',
        enabled: false,
        toolOsDefaultState: 'loadable',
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
    goalMode: false,
    selectedPromptFeatureLabels: [],
    autoPromptFeatureLabels: [],
    availableSkills: [],
    executionPlanPreview: null,
    activeContextArtifacts: [],
    activeContextGovernanceReport: null,
    sessionActiveDirectives: [],
    currentExecutionAdvice: null,
    browserModeProjectActivityCount: null,
    recentToolFailures: [],
    autoMemoryEnabled: true,
    projectExecutionWorkflow: null,
    projectAiRulesPrompt: null,
    devEnvironmentContext: null,
    workspaceFilesystemTouchHint: null,
    workspaceActiveEditorHint: null,
    workspaceCollaborationHint: null,
    ...overrides,
  }
}

test('prompt runtime segments live behind a split module boundary', () => {
  const wrapperPath = resolve(RootDir, 'packages/agent-runtime/src/prompts/segments/index.ts')
  const runtimePath = resolve(RootDir, 'packages/agent-runtime/src/prompts/segments/runtime.ts')
  const browserPath = resolve(RootDir, 'packages/agent-runtime/src/prompts/segments/browser.ts')
  const workspacePath = resolve(RootDir, 'packages/agent-runtime/src/prompts/segments/workspace.ts')
  const memoryPath = resolve(RootDir, 'packages/agent-runtime/src/prompts/segments/memory.ts')
  const taskPath = resolve(RootDir, 'packages/agent-runtime/src/prompts/segments/task.ts')

  assert.equal(existsSync(wrapperPath), true)
  assert.equal(existsSync(runtimePath), true)
  assert.equal(existsSync(browserPath), true)
  assert.equal(existsSync(workspacePath), true)
  assert.equal(existsSync(memoryPath), true)
  assert.equal(existsSync(taskPath), true)
  assert.equal(readFileSync(wrapperPath, 'utf8').split('\n').length <= 40, true)
  assert.equal(readFileSync(runtimePath, 'utf8').split('\n').length <= 700, true)
})

test('active prompt sources do not route through retired ToolOS helpers', () => {
  const promptSourcePaths = [
    'packages/agent-runtime/src/prompts/catalog.ts',
    'packages/agent-runtime/src/prompts/segments/runtime.ts',
    'packages/agent-runtime/src/prompts/segments/workspace.ts',
    'packages/agent-runtime/src/prompts/segments/task.ts',
    'packages/agent-runtime/src/agent/ToolSpaceBootstrapPlanner.ts',
  ]

  for (const relativePath of promptSourcePaths) {
    const source = readFileSync(resolve(RootDir, relativePath), 'utf8')

    assert.doesNotMatch(
      source,
      /tool_request|tool_batch|tool_find|tool_page|availability:"all"|availability 使用/,
      `${relativePath} should only describe the current tool_map/tool_replace flow`
    )
  }
})

test('createRuntimePromptSegments injects P0 tool quality guidance only in dev console', () => {
  const chatRegistry = new PromptRegistry(createRuntimePromptSegments(createSnapshot()))
  const chatSegment = chatRegistry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.development-tool-quality-p0')

  assert.equal(chatSegment, undefined)

  const devWorkbenchRegistry = new PromptRegistry(
    createRuntimePromptSegments(createSnapshot({ agentSurfaceId: 'dev-workbench' }))
  )
  const devWorkbenchSegment = devWorkbenchRegistry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.development-tool-quality-p0')

  assert.ok(devWorkbenchSegment)
  assert.match(devWorkbenchSegment.text, /DEV 控制台 P0/)
  assert.match(devWorkbenchSegment.text, /工具\/系统能力需要优化/)
  assert.match(devWorkbenchSegment.text, /先归因/)
  assert.match(devWorkbenchSegment.text, /系统\/运行态 bug/)
  assert.match(devWorkbenchSegment.text, /模型决策问题/)
  assert.match(devWorkbenchSegment.text, /继续推进/)
  assert.match(devWorkbenchSegment.text, /禁止沉默绕过/)
  assert.match(devWorkbenchSegment.text, /统一注册\/分发\/参数校验\/错误包装/)
  assert.match(devWorkbenchSegment.text, /非阻断/)
  assert.match(devWorkbenchSegment.text, /主动审计系统提示词质量/)
  assert.match(devWorkbenchSegment.text, /包括但不限于/)
  assert.match(devWorkbenchSegment.text, /提示词优化建议/)
  assert.match(devWorkbenchSegment.text, /问题位置\/类型、影响、修改建议和预期收益/)
})

test('createRuntimePromptSegments injects global visible execution and closure guidance', () => {
  const registry = new PromptRegistry(createRuntimePromptSegments(createSnapshot()))
  const segment = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.visible-execution-closure')

  assert.ok(segment)
  assert.match(segment.text, /可见执行与收尾/)
  assert.match(segment.text, /工具批次前/)
  assert.match(segment.text, /不要连续多轮只发工具调用/)
  assert.match(segment.text, /拿到足够证据后/)
  assert.match(segment.text, /最后一条可见回复必须总结/)
  assert.match(segment.text, /结论\/已完成/)
  assert.match(segment.text, /验证\/未覆盖/)
  assert.match(segment.text, /下一步或阻塞点/)

  const devWorkbenchRegistry = new PromptRegistry(
    createRuntimePromptSegments(createSnapshot({ agentSurfaceId: 'dev-workbench' }))
  )
  const devWorkbenchSegment = devWorkbenchRegistry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.visible-execution-closure')

  assert.ok(devWorkbenchSegment)
})

test('createRuntimePromptSegments tells the parent to continue and wait explicitly', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general'],
        toolCapabilityCategories: [
          createToolCategorySummary('general', '通用能力', ['dispatch_agent']),
        ],
      })
    )
  )
  const segment = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.sub-agent-dispatch')

  assert.ok(segment)
  assert.match(segment.text, /可并行且不阻塞主链路/)
  assert.match(segment.text, /继续非重叠工作/)
  assert.match(segment.text, /主动收束/)
  assert.match(segment.text, /read_background_job_output/)
  assert.match(segment.text, /mode=sync/)
  assert.match(segment.text, /可等待 job/)
  assert.match(segment.text, /mode=async/)
})

test('createRuntimePromptSegments injects session active directives as high-priority user segment', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        sessionActiveDirectives: [
          {
            id: 'directive-1',
            kind: 'requirement',
            scope: 'session',
            status: 'active',
            sessionId: 'session-1',
            title: '禁止开分支',
            content: '不要在本 session 开新分支。',
            metadata: { directive: true, directiveType: 'prohibition' },
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      } as Partial<RuntimePromptSnapshot>)
    )
  )
  const segment = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.session-active-directives')

  assert.ok(segment)
  assert.equal(segment.source, 'user')
  assert.equal(segment.priority < 1000, true)
  assert.match(segment.text, /Session 活跃约束/)
  assert.match(segment.text, /禁止开分支/)
  assert.match(segment.text, /不要在本 session 开新分支/)
  assert.match(segment.text, /constraints/)
})

test('createRuntimePromptSegments keeps session active directives under tight prompt budgets', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        sessionActiveDirectives: [
          {
            id: 'directive-1',
            kind: 'requirement',
            scope: 'session',
            status: 'active',
            sessionId: 'session-1',
            title: '禁止自动重建索引',
            content: '不要自动批量重建索引。',
            metadata: { directive: true, directiveType: 'prohibition' },
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      } as Partial<RuntimePromptSnapshot>)
    )
  )
  const composed = registry.compose()
  const segment = composed.dynamicParts.find(
    (part) => part.id === 'runtime.session-active-directives'
  )

  assert.ok(segment)
  assert.equal(segment.source, 'user')
  assert.equal(segment.priority < 1000, true)
})

test('createRuntimePromptSegments injects task constraint lifecycle guidance before directives exist', () => {
  const registry = new PromptRegistry(createRuntimePromptSegments(createSnapshot()))
  const segment = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.session-active-directive-tools')

  assert.ok(segment)
  assert.match(segment.text, /active directive/)
  assert.doesNotMatch(segment.text, /create_goal|update_goal|get_goal/)
  assert.match(segment.text, /禁止/)
  assert.match(segment.text, /不要再/)
  assert.match(segment.text, /取消/)
  assert.match(segment.text, /普通问候/)
})

test('createRuntimePromptSegments uses goal lifecycle guidance only when goal tools are visible', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCapabilityCategories: [
          createToolCategorySummary('general', '通用能力', [
            'get_goal',
            'create_goal',
            'update_goal',
          ]),
        ],
      })
    )
  )
  const segment = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.session-active-directive-tools')

  assert.ok(segment)
  assert.match(segment.text, /constraints/)
  assert.match(segment.text, /create_goal/)
  assert.match(segment.text, /update_goal/)
  assert.match(segment.text, /普通问候/)
})

test('createRuntimePromptSegments keeps goal steps separate from visible execution plans', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        goalMode: true,
        userRequestedPlan: true,
        toolCapabilityCategories: [
          createToolCategorySummary('general', '通用能力', [
            'get_goal',
            'create_goal',
            'update_goal',
          ]),
        ],
      })
    )
  )
  const composition = registry.compose()
  const directiveSegment = composition.dynamicParts.find(
    (part) => part.id === 'runtime.session-active-directive-tools'
  )
  const planSegment = composition.dynamicParts.find(
    (part) => part.id === 'runtime.plan-maintenance'
  )

  assert.ok(directiveSegment)
  assert.match(directiveSegment.text, /goal steps/)
  assert.match(directiveSegment.text, /不替代 update_plan/)
  assert.doesNotMatch(directiveSegment.text, /可见步骤.*统一维护在 goal/)
  assert.doesNotMatch(directiveSegment.text, /替代单独的 plan 状态/)

  assert.ok(planSegment)
  assert.match(planSegment.text, /最小探测/)
  assert.match(planSegment.text, /create_goal/)
  assert.match(planSegment.text, /update_plan/)
  assert.match(planSegment.text, /不能只把步骤写进 create_goal\.steps/)
})

test('createRuntimePromptSegments injects goal mode completion guidance when enabled', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(createSnapshot({ goalMode: true }))
  )
  const segment = registry.compose().dynamicParts.find((part) => part.id === 'runtime.goal-mode')

  assert.ok(segment)
  assert.match(segment.text, /目标模式/)
  assert.match(segment.text, /create_goal/)
  assert.match(segment.text, /get_goal/)
  assert.match(segment.text, /update_goal/)
  assert.match(segment.text, /不要因为时间或步数预算提前收尾/)
  assert.match(segment.text, /目标已完成/)
  assert.match(segment.text, /明确阻塞/)
})

test('createRuntimePromptSegments keeps visible closure guidance for pure chat sessions', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory'],
        modifiedCount: 0,
      })
    )
  )
  const segment = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.visible-execution-closure')

  assert.ok(segment)
  assert.match(segment.text, /最后一条可见回复必须总结/)
})

test('createRuntimePromptSegments tells the model to propose a visible plan and ask before implementation', () => {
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
  assert.match(withPlanSegment.text, /steps/)
  assert.match(withPlanSegment.text, /update_plan/)
  assert.match(withPlanSegment.text, /开始实质推进前/)
  assert.match(withPlanSegment.text, /show_user_action_cards/)
  assert.match(withPlanSegment.text, /实施此计划/)
  assert.match(withPlanSegment.text, /调整计划/)
  assert.match(withPlanSegment.text, /用户确认后/)
  assert.doesNotMatch(withPlanSegment.text, /简单任务不建计划/)
  assert.doesNotMatch(withPlanSegment.text, /能同批/)
})

test('createRuntimePromptSegments hides internal execution plans until plan mode is enabled', () => {
  const defaultExecutionSnapshot = createSnapshot({
    executionPlanPreview: '1. 执行系统任务(待处理)',
    currentExecutionAdvice: 'auto-continue / 执行系统任务',
    userRequestedPlan: false,
  })
  const withoutPlanParts = new PromptRegistry(
    createRuntimePromptSegments(defaultExecutionSnapshot)
  ).compose().dynamicParts

  assert.equal(
    withoutPlanParts.find((part) => part.id === 'runtime.execution-plan'),
    undefined
  )
  assert.equal(
    withoutPlanParts.find((part) => part.id === 'runtime.execution-advice'),
    undefined
  )

  const withPlanParts = new PromptRegistry(
    createRuntimePromptSegments({
      ...defaultExecutionSnapshot,
      userRequestedPlan: true,
    })
  ).compose().dynamicParts

  assert.match(
    withPlanParts.find((part) => part.id === 'runtime.execution-plan')?.text ?? '',
    /执行系统任务/
  )
  assert.match(
    withPlanParts.find((part) => part.id === 'runtime.execution-advice')?.text ?? '',
    /auto-continue/
  )
})

test('createRuntimePromptSegments injects dynamic tool capability map', () => {
  const registry = new PromptRegistry(createRuntimePromptSegments(createSnapshot()))

  const capabilityMap = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.tool-capability-map')

  assert.ok(capabilityMap)
  assert.match(capabilityMap.text, /Agent 工具执行链路/)
  assert.match(capabilityMap.text, /tool_map/)
  assert.match(capabilityMap.text, /tool_replace/)
  assert.doesNotMatch(capabilityMap.text, /tool_request/)
  assert.doesNotMatch(capabilityMap.text, /tool_batch/)
  assert.doesNotMatch(capabilityMap.text, /tool_reflect/)
  assert.match(capabilityMap.text, /\[动态检索句柄]/)
  assert.match(capabilityMap.text, /风险审批/)
  assert.doesNotMatch(capabilityMap.text, /工具模式/)
  assert.doesNotMatch(capabilityMap.text, /插件\/权限/)
  assert.doesNotMatch(capabilityMap.text, /确认输入、权限/)
  assert.doesNotMatch(capabilityMap.text, /不启用新工具\/插件\/权限/)
})

test('createRuntimePromptSegments injects a system-wide progressive tool protocol', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: [
          'general',
          'workspace-inspect',
          'workspace-edit',
          'workspace-execute',
          'browser',
          'office',
          'memory',
          'knowledge',
          'web',
          'system-control',
        ],
        toolCapabilityCategories: [
          defaultGeneralToolCategory,
          ...workspaceToolCategories,
          createToolCategorySummary('workspace-execute', '工作区执行', [
            'ws_run_command',
            'run_verification_plan',
          ]),
          createToolCategorySummary('browser', '浏览器', [
            'enter_browser_site',
            'browser_inspect_page',
          ]),
          createToolCategorySummary('office', '办公文档', ['create_word_document']),
          createToolCategorySummary('memory', '记忆', ['search_memories', 'save_memory']),
          createToolCategorySummary('knowledge', '知识库', ['knowledge_search']),
          createToolCategorySummary('web', '网页搜索', ['web_search']),
          createToolCategorySummary('system-control', '系统控制', ['run_command']),
        ],
      })
    )
  )

  const capabilityMap = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.tool-capability-map')

  assert.ok(capabilityMap)
  assert.match(capabilityMap.text, /通用工具协议/)
  assert.match(
    capabilityMap.text,
    /discover\/search\/list -> stat\/inspect\/read\(bounded\) -> resolve\/plan -> evidence\/execute -> verify/
  )
  assert.match(capabilityMap.text, /复杂工具/)
  assert.match(capabilityMap.text, /schema\/description/)
  assert.match(capabilityMap.text, /tool_map/)
  assert.match(capabilityMap.text, /tool_replace/)
  assert.doesNotMatch(capabilityMap.text, /tool_batch/)
  assert.doesNotMatch(capabilityMap.text, /tool_request/)
  assert.doesNotMatch(capabilityMap.text, /availability:"all"/)
  assert.match(capabilityMap.text, /toolOsState/)
  assert.match(capabilityMap.text, /resident 可直接调用/)
  assert.match(capabilityMap.text, /needs_setup 先处理 activation\.dependencies/)
  assert.match(capabilityMap.text, /下一轮再调用真实 schema/)
  assert.doesNotMatch(
    capabilityMap.text,
    /tool_read\(ids:\["tool:<name>"\], detail:"schema_preview"\)/
  )
  assert.match(capabilityMap.text, /只使用当前真实暴露的工具，不要猜工具名/)
  assert.doesNotMatch(capabilityMap.text, /ws_list_files/)
  assert.doesNotMatch(capabilityMap.text, /ws_read[\s\S]*文件正文/)
  assert.doesNotMatch(capabilityMap.text, /工作区写改/)
  assert.match(capabilityMap.text, /truncated|has_more|next_cursor/)
  assert.match(capabilityMap.text, /browser/)
  assert.match(capabilityMap.text, /office/)
  assert.match(capabilityMap.text, /memory\/knowledge\/web/)
})

test('createRuntimePromptSegments keeps workspace tool protocol in its own segment', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'workspace-inspect', 'workspace-edit', 'workspace-execute'],
        toolCapabilityCategories: [
          defaultGeneralToolCategory,
          ...workspaceToolCategories,
          createToolCategorySummary('workspace-execute', '工作区执行', [
            'ws_run_command',
            'run_verification_plan',
          ]),
        ],
      })
    )
  )

  const workspaceProtocol = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.workspace-tool-protocol')

  assert.ok(workspaceProtocol)
  assert.match(workspaceProtocol.text, /Workspace 工具协议/)
  assert.match(workspaceProtocol.text, /ws_list_files[\s\S]*maxDepth/)
  assert.match(workspaceProtocol.text, /ws_list_files[\s\S]*limit[\s\S]*必传/)
  assert.match(workspaceProtocol.text, /maxDepth[\s\S]*不是 depth/)
  assert.match(workspaceProtocol.text, /ws_read[\s\S]*文件正文/)
  assert.match(workspaceProtocol.text, /range:\{startLine,endLine\}/)
  assert.match(workspaceProtocol.text, /不支持[\s\S]*ranges/)
  assert.match(workspaceProtocol.text, /工作区写改/)
  assert.match(workspaceProtocol.text, /BASE_REVISION_MISMATCH/)
  assert.match(workspaceProtocol.text, /workspace execute/)
})

test('createRuntimePromptSegments injects the tool protocol even without general tools', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['browser'],
        toolCapabilityCategories: [
          createToolCategorySummary('browser', '浏览器', [
            'enter_browser_site',
            'browser_inspect_page',
          ]),
        ],
      })
    )
  )

  const capabilityMap = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.tool-capability-map')

  assert.ok(capabilityMap)
  assert.match(capabilityMap.text, /通用工具协议/)
  assert.match(capabilityMap.text, /browser/)
})

test('createRuntimePromptSegments keeps tiny budget free of tool workflow manuals', () => {
  const composition = new PromptRegistry(
    createRuntimePromptSegments(createSnapshot({ runProfile: 'tiny' }))
  ).compose()

  assert.equal(
    composition.dynamicParts.find((part) => part.id === 'runtime.tool-capability-map'),
    undefined
  )

  const budget = composition.dynamicParts.find((part) => part.id === 'runtime.run-profile')
  assert.equal(budget, undefined)

  const session = composition.dynamicParts.find((part) => part.id === 'runtime.session')
  assert.ok(session)
  assert.equal(
    session.text,
    '输出语言：简体中文；reasoning/thinking 默认同语言，本轮 <reasoning-language> 可覆盖。'
  )
})

test('createRuntimePromptSegments injects project coding response style', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        roleId: 'coder',
        roleLabel: '编码者',
        agentSurfaceId: 'workbench-ai',
        workflowType: 'coding-task',
        activeWorkspaceRoot: '/repo',
        activeWorkspaceRootSource: 'project',
        toolCategories: ['general', 'workspace-inspect', 'workspace-edit', 'workspace-execute'],
      })
    )
  )

  const responseStyle = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.response-style')

  assert.ok(responseStyle)
  assert.match(responseStyle.text, /项目\/代码工作区/)
  assert.match(responseStyle.text, /不要使用 emoji/)
  assert.match(responseStyle.text, /变更/)
  assert.match(responseStyle.text, /验证/)
  assert.match(responseStyle.text, /剩余风险/)
})

test('createRuntimePromptSegments adapts response style for browser workspace', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        roleId: 'browser',
        roleLabel: '浏览器',
        agentSurfaceId: 'browser-control',
        workflowType: 'system-task',
        browserModeActive: true,
        browserUrl: 'https://example.test/',
        toolCategories: ['general', 'browser'],
      })
    )
  )

  const responseStyle = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.response-style')

  assert.ok(responseStyle)
  assert.match(responseStyle.text, /浏览器工作区/)
  assert.match(responseStyle.text, /页面状态/)
  assert.match(responseStyle.text, /URL/)
  assert.match(responseStyle.text, /selector/)
})

test('createRuntimePromptSegments keeps system task response style lighter', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        roleId: 'operator',
        roleLabel: '操作者',
        workflowType: 'system-task',
        toolCategories: ['general', 'system-control'],
      })
    )
  )

  const responseStyle = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.response-style')

  assert.ok(responseStyle)
  assert.match(responseStyle.text, /系统\/日常任务/)
  assert.match(responseStyle.text, /自然/)
  assert.doesNotMatch(responseStyle.text, /不要使用 emoji/)
})

test('createRuntimePromptSegments adds role-specific response guidance for sub agents', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        roleId: 'architect',
        roleLabel: '架构师',
        workflowType: 'architecture-task',
        activeWorkspaceRoot: '/repo',
        activeWorkspaceRootSource: 'project',
        toolCategories: ['general', 'workspace-inspect'],
      })
    )
  )

  const responseStyle = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.response-style')

  assert.ok(responseStyle)
  assert.match(responseStyle.text, /角色输出/)
  assert.match(responseStyle.text, /架构师/)
  assert.match(responseStyle.text, /不变量/)
  assert.match(responseStyle.text, /取舍/)
})

test('createRuntimePromptSegments softens response style for creative widget work', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        selectedPromptFeatureLabels: ['HTML Artifact', 'Widget'],
      })
    )
  )

  const responseStyle = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.response-style')

  assert.ok(responseStyle)
  assert.match(responseStyle.text, /创作\/写作\/Widget/)
  assert.match(responseStyle.text, /先给体验/)
  assert.match(responseStyle.text, /再补技术细节/)
})

test('createRuntimePromptSegments keeps dynamic prompt segments within character budgets', () => {
  const snapshots = [
    createSnapshot(),
    createSnapshot({ goalMode: true, userRequestedPlan: true }),
    createSnapshot({
      activeWorkspaceRoot: '/tmp/project',
      activeWorkspaceRootSource: 'project',
      visibleRoots: ['/tmp/project'],
      modifiedCount: 3,
      verificationStatus: '待验证',
      toolCategories: ['general', 'workspace-inspect', 'workspace-edit', 'memory', 'knowledge'],
      toolCapabilityCategories: [
        defaultGeneralToolCategory,
        ...workspaceToolCategories,
        createToolCategorySummary('memory', '记忆', ['search_memories', 'save_memory']),
        createToolCategorySummary('knowledge', '知识', ['search_knowledge']),
      ],
    }),
  ]

  for (const snapshot of snapshots) {
    const composition = new PromptRegistry(createRuntimePromptSegments(snapshot)).compose()
    const totalChars = composition.dynamicParts.reduce(
      (total, part) => total + (part.text?.length ?? 0),
      0
    )

    assert.ok(totalChars <= 9_000, `dynamic prompt total should stay <=9000, got ${totalChars}`)
    for (const part of composition.dynamicParts) {
      const length = part.text?.length ?? 0
      assert.ok(length <= 1_800, `${part.id} should stay <=1800 chars, got ${length}`)
    }
  }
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
  assert.match(capabilityHints.text, /tool_map/)
  assert.match(capabilityHints.text, /tool_replace/)
  assert.doesNotMatch(capabilityHints.text, /tool_request/)
  assert.doesNotMatch(capabilityHints.text, /tool_batch/)
  assert.doesNotMatch(capabilityHints.text, /create_word_document/)
})

test('createRuntimePromptSegments lets model decide memory writes when memory tools are enabled', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory', 'knowledge'],
        verificationStatus: '无',
      })
    )
  )

  const composition = registry.compose()
  const memoryAutonomy = composition.dynamicParts.find(
    (part) => part.id === 'runtime.memory-autonomy'
  )
  const routing = composition.dynamicParts.find(
    (part) => part.id === 'runtime.memory-routing'
  )

  assert.ok(memoryAutonomy)
  assert.match(memoryAutonomy.text, /低频自动记忆通道/)
  assert.match(memoryAutonomy.text, /只有你判断值得长期复用/)
  assert.match(memoryAutonomy.text, /默认跳过/)
  assert.match(memoryAutonomy.text, /检索已有记忆/)
  assert.match(memoryAutonomy.text, /合并旧记录/)
  assert.match(memoryAutonomy.text, /不要新建平行重复记忆/)
  assert.equal(routing, undefined)
})

test('createRuntimePromptSegments injects memory knowledge routing after verification passes', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory', 'knowledge'],
        verificationStatus: '通过',
      })
    )
  )

  const composition = registry.compose()
  const routing = composition.dynamicParts.find(
    (part) => part.id === 'runtime.memory-routing'
  )

  assert.ok(routing)
  assert.match(routing.text, /记忆上升为知识/)
  assert.match(routing.text, /对应工作区文档/)
  assert.match(routing.text, /同步知识库/)
  assert.match(routing.text, /先找路线和坑/)
})

test('createRuntimePromptSegments keeps knowledge routing gated before task is verified', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'memory', 'knowledge'],
        verificationStatus: '无', // 默认初始状态
        modifiedCount: 0,
      })
    )
  )
  const composition = registry.compose()

  assert.ok(composition.dynamicParts.find((part) => part.id === 'runtime.memory-autonomy'))
  assert.equal(
    composition.dynamicParts.find((part) => part.id === 'runtime.memory-routing'),
    undefined
  )
})

test('createRuntimePromptSegments keeps memory autonomy independent from verification status', () => {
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

  assert.ok(withVerification.dynamicParts.find((p) => p.id === 'runtime.memory-autonomy'))
  assert.ok(withVerification.dynamicParts.find((p) => p.id === 'runtime.memory-routing'))
  assert.ok(withoutVerification.dynamicParts.find((p) => p.id === 'runtime.memory-autonomy'))
  assert.equal(
    withoutVerification.dynamicParts.find((p) => p.id === 'runtime.memory-routing'),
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
            toolOsDefaultState: 'loadable',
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
  assert.match(capabilityMap.text, /tool_map/)
  assert.match(capabilityMap.text, /tool_replace/)
  assert.doesNotMatch(capabilityMap.text, /tool_request/)
  assert.doesNotMatch(capabilityMap.text, /tool_batch/)
  assert.match(capabilityMap.text, /工具 schema/)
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
  assert.match(browserIntent.text, /不要.*外部.*打开/)
})

// 历史上还存在 'open-external' 意图，对应在外部系统浏览器打开 URL；
// 该能力已下线（统一走内部浏览器或 request-browser-plugin），相关测试随之移除。

test('createRuntimePromptSegments requests silent browser plugin activation before site entry', () => {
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
  // 浏览器是独立工作区：不再走 plugin:browser 静默启用，改派浏览器子 agent 或申请整体切换。
  assert.match(browserIntent.text, /dispatch_agent/)
  assert.match(browserIntent.text, /workspace_switch_root/)
  assert.match(browserIntent.text, /enter_browser_site/)
  assert.doesNotMatch(browserIntent.text, /plugin:browser|capability:browser/)
  assert.doesNotMatch(browserIntent.text, /tool_read/)
  assert.match(browserIntent.text, /内部浏览器/)
  assert.doesNotMatch(browserIntent.text, /手动开启/)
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
        toolCategories: ['general', 'workspace-inspect', 'workspace-edit'],
        activeWorkspaceRoot: '/tmp/project',
        activeWorkspaceRootSource: 'project',
        toolCapabilityCategories: [defaultGeneralToolCategory, ...workspaceToolCategories],
        modifiedCount: 2,
        modifiedCountIsAcknowledged: true,
        verificationStatus: '通过',
      })
    )
  )
  const composition = registry.compose()
  const coding = composition.dynamicParts.find((part) => part.id === 'runtime.coding-session')
  const workspaceProtocol = composition.dynamicParts.find(
    (part) => part.id === 'runtime.workspace-tool-protocol'
  )

  assert.ok(coding)
  assert.match(coding.text, /不要重复运行相同验证/)
  assert.ok(workspaceProtocol)
  assert.match(workspaceProtocol.text, /工作区写改/)
  assert.match(workspaceProtocol.text, /BASE_REVISION_MISMATCH/)
})

test('createRuntimePromptSegments keeps low-depth coding status free of verification nudges', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        thinkingDepth: 'fast',
        toolCategories: ['general', 'workspace-inspect', 'workspace-edit'],
        activeWorkspaceRoot: '/tmp/project',
        activeWorkspaceRootSource: 'project',
        modifiedCount: 2,
        verificationStatus: '通过',
      })
    )
  )
  const coding = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.coding-session')

  assert.ok(coding)
  assert.doesNotMatch(coding.text, /未检查/)
  assert.doesNotMatch(coding.text, /不要重复运行相同验证/)
  assert.doesNotMatch(coding.text, /检查 diff/)
})

test('createRuntimePromptSegments injects a general execution workflow for coding tasks', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        workflowType: 'coding-task',
        toolCategories: ['general', 'workspace-inspect', 'workspace-edit'],
        activeWorkspaceRoot: '/tmp/project',
        activeWorkspaceRootSource: 'project',
        toolCapabilityCategories: [defaultGeneralToolCategory, ...workspaceToolCategories],
      })
    )
  )
  const toolMap = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.tool-capability-map')
  const workspaceProtocol = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.workspace-tool-protocol')

  assert.ok(toolMap)
  assert.match(toolMap.text, /Agent 工具执行链路/)
  assert.match(toolMap.text, /动态上下文/)
  assert.ok(workspaceProtocol)
  assert.match(workspaceProtocol.text, /工作区写改/)
})

test('createRuntimePromptSegments injects project and dev-workbench workflows when available', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        developerContext: 'dev-workbench',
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
  const devWorkbenchWorkflow = composition.dynamicParts.find(
    (part) => part.id === 'runtime.dev-workbench-workflow'
  )

  assert.ok(projectWorkflow)
  assert.match(projectWorkflow.text, /VelarOS Desktop/)
  assert.match(projectWorkflow.text, /bun run check/)
  assert.ok(devWorkbenchWorkflow)
  assert.match(devWorkbenchWorkflow.text, /开发工作台流程/)
  assert.match(devWorkbenchWorkflow.text, /当前项目的常规验证入口/)
  assert.match(devWorkbenchWorkflow.text, /velaros agent \/ quality CLI/)
})

test('createRuntimePromptSegments omits execution workflow for non-coding tool sets', () => {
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
  assert.equal(ids.includes('runtime.coding-session'), false)
  assert.equal(ids.includes('runtime.turn-throughput'), false)
})

test('createRuntimePromptSegments injects workspace context when a user project is active', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'workspace-inspect', 'workspace-edit'],
        activeWorkspaceRoot: '/tmp/project',
        activeWorkspaceRootSource: 'project',
        modifiedCount: 1,
      })
    )
  )
  const ids = registry.compose().dynamicParts.map((part) => part.id)

  assert.ok(ids.includes('runtime.workspace-roots'))
  assert.ok(ids.includes('runtime.workspace-tool-protocol'))
  assert.ok(ids.includes('runtime.file-placement'))
  assert.ok(ids.includes('runtime.tool-capability-map'))
  assert.ok(ids.includes('runtime.coding-session'))
})

test('createRuntimePromptSegments omits workspace-roots when active workspace is the session itself', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'workspace-inspect', 'workspace-edit'],
        activeWorkspaceRoot: null,
        activeWorkspaceRootSource: null,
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
        activeWorkspaceRoot: '/Users/mac/projects/my-app',
        activeWorkspaceRootSource: 'project',
        visibleRoots: ['[project] /Users/mac/projects/my-app'],
      })
    )
  )
  const workspaceRoots = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.workspace-roots')

  assert.ok(workspaceRoots)
  assert.match(workspaceRoots.text, /\/Users\/mac\/projects\/my-app/)
  assert.match(workspaceRoots.text, /project/)
  // session 工区路径不应重复呈现
  assert.doesNotMatch(workspaceRoots.text, /session 工区可通过/)
})

test('createRuntimePromptSegments workspace-roots exposes workspace proxy ids', () => {
  const registry = new PromptRegistry(
    createRuntimePromptSegments(
      createSnapshot({
        toolCategories: ['general', 'workspace-inspect'],
        activeWorkspaceRoot: '/repo/a',
        activeWorkspaceRootSource: 'project',
        visibleRoots: ['[project] /repo/a', '[project] /repo/b'],
        workspaceCrewInstances: [
          {
            instanceId: 'project-1',
            label: 'a',
            spaceKind: 'project',
            root: '/repo/a',
            laneSourceSessionId: 'session-1:workspace-lane:project-1',
          },
          {
            instanceId: 'project-2',
            label: 'b',
            spaceKind: 'project',
            root: '/repo/b',
            laneSourceSessionId: 'session-1:workspace-lane:project-2',
          },
        ],
      })
    )
  )
  const workspaceRoots = registry
    .compose()
    .dynamicParts.find((part) => part.id === 'runtime.workspace-roots')

  assert.ok(workspaceRoots)
  assert.match(workspaceRoots.text, /Workspace proxies/)
  assert.match(workspaceRoots.text, /project-2 -> \/repo\/b/)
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

test('createRuntimePromptSegments session segment contains only response language guidance', () => {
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
  assert.match(session.text, /当前界面语言：简体中文/)
  assert.match(session.text, /最终回复、状态说明和工具前后说明默认使用简体中文/)
  assert.match(session.text, /可见思考过程\/reasoning 摘要默认使用简体中文/)
  assert.match(session.text, /<reasoning-language>/)
  // 不应包含路径、角色、工作区信息
  assert.doesNotMatch(session.text, /session 工区/)
  assert.doesNotMatch(session.text, /当前角色/)
  assert.doesNotMatch(session.text, /工作区/)
})
