import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'

import { createWorkspaceRuntimePromptSegments } from '../../../packages/agent-runtime/src/prompts/segments/workspace'
import type { RuntimePromptSnapshot } from '../../../packages/agent-runtime/src/prompts/segments/shared'

// 战役三批4 锁:file-placement 是互斥教义 canonical,「派子 Agent」句按
// dispatch_agent 是否暴露两态——子 agent 剖面(嵌套硬禁)不得再被指去找 dispatch_agent。

function makeSnapshot(overrides: Partial<RuntimePromptSnapshot>): RuntimePromptSnapshot {
  return {
    locale: 'zh-CN',
    roleId: 'solo-agent',
    roleLabel: 'Solo',
    workflowType: 'chat',
    thinkingDepth: 'medium',
    developerContext: null,
    agentSurfaceId: 'chat',
    activeWorkspaceSpace: 'system',
    browserModeActive: false,
    browserUrl: null,
    browserWorkspaceRoot: null,
    browserIntentHint: null,
    browserAssetSummary: null,
    activeWorkspaceRoot: null,
    activeWorkspaceRootSource: null,
    visibleRoots: [],
    hiddenRootCount: 0,
    workspaceCrewInstances: [],
    toolCategories: ['system-control'],
    toolSurfaceProfile: 'standard',
    runProfile: 'balanced',
    toolCapabilityCategories: [],
    requestableToolCapabilityCategories: [],
    systemToolHints: [],
    canRefreshShellEnvironment: false,
    canStartBackgroundCommands: false,
    modifiedCount: 0,
    modifiedCountIsAcknowledged: false,
    verificationStatus: 'idle',
    canUpdatePlan: false,
    userRequestedPlan: false,
    proposalMode: false,
    goalMode: false,
    selectedPromptFeatureLabels: [],
    autoPromptFeatureLabels: [],
    availableSkills: [],
    customSubAgents: [],
    executionPlanPreview: null,
    activeContextArtifacts: [],
    activeContextGovernanceReport: null,
    sessionActiveDirectives: [],
    browserModeProjectActivityCount: null,
    currentExecutionAdvice: null,
    recentToolFailures: [],
    autoMemoryEnabled: false,
    projectExecutionWorkflow: null,
    projectAiRulesPrompt: null,
    devEnvironmentContext: null,
    workspaceCollaborationHint: null,
    ...overrides,
  } as RuntimePromptSnapshot
}

function renderFilePlacement(snapshot: RuntimePromptSnapshot): string {
  const segments = createWorkspaceRuntimePromptSegments(snapshot)
  const seg = segments.find((s) => s.id === 'runtime.file-placement')
  expect(seg).toBeTruthy()
  const rendered =
    typeof (seg as { text?: unknown }).text === 'string'
      ? ((seg as { text: string }).text)
      : String((seg as { render?: (c: unknown) => unknown }).render?.({}) ?? '')
  return rendered
}

describe('file-placement 互斥教义两态(批4)', () => {
  test('dispatch_agent 暴露(主 agent):派子 Agent 变体', () => {
    const text = renderFilePlacement(
      makeSnapshot({
        toolCapabilityCategories: [
          {
            id: 'control',
            label: '控制',
            tools: [{ name: 'dispatch_agent', label: '派发' }],
          } as never,
        ],
      })
    )
    expect(text).toContain('派遣子 Agent（dispatch_agent）到对应空间执行')
    expect(text).toContain('其他空间工具不可见、也不能 tool_replace 换入')
    expect(text).not.toContain('由主 Agent 处理')
  })

  test('dispatch_agent 未暴露(子 agent 嵌套硬禁):不指去找 dispatch_agent', () => {
    const text = renderFilePlacement(makeSnapshot({}))
    expect(text).toContain('由主 Agent 处理')
    expect(text).not.toContain('dispatch_agent）到对应空间执行')
    expect(text).not.toContain('再派子 Agent 到该项目执行')
  })

  test('workbench 变体只留文件放置+roots 行(互斥宣言归 SoloProfile)', () => {
    const text = renderFilePlacement(makeSnapshot({ agentSurfaceId: 'workbench-ai' }))
    expect(text).toContain('文件放置')
    expect(text).toContain('workspace_roots 只读确认 Workbench 绑定的项目')
    expect(text).not.toContain('三套并列空间')
    expect(text).not.toContain('dispatch_agent')
  })
})
