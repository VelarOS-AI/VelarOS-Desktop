import type { ModelMessage } from 'ai'

import type { ToolCategoryId } from '@velaros/core/types'

import { extractLatestUserText } from './prompt/browser-intent'

const KernelDiscoveryTools = new Set(['tool_map', 'tool_find'])
const MaxForcedDiscoveryPerFingerprint = 2

const GreetingOnlyPattern =
  /^(你好|您好|嗨|哈喽|hello|hi|hey|早上好|晚上好|下午好)[!！。.\s]*$/i
const WorkspaceInspectPattern =
  /(读代码|看代码|去读|源码|当前实现|系统实现|代码|文件|仓库|repo|repository|source|implementation|read\s+code|inspect\s+code)/i
const WorkspaceEditPattern =
  /(修一下|修复|改一下|修改|实现一下|帮我实现|重构|补一下|bug|保存到项目|保存到工作区|写入项目|写入工作区|fix|change|implement|refactor|patch)/i
const WorkspaceExecutePattern =
  /(跑测试|验证|执行命令|命令|终端|typecheck|test|verify|run\s+test|command)/i
const BrowserPattern =
  /(localhost|https?:\/\/|网页|网站|浏览器|页面|截图|点击|打开链接|访问|browser|webpage|website|screenshot|click|visit|open\s+.+url)/i
const OfficePattern =
  /(ppt|powerpoint|演示文稿|word|docx|excel|xlsx|表格|pdf|幻灯片|presentation|spreadsheet|document)/i
const WebKnowledgePattern =
  /(联网|网页搜索|网上|最新|新闻|资料|web\s*search|latest|news|search\s+the\s+web)/i
const MemoryKnowledgePattern = /(记忆|知识库|知识|memory|knowledge)/i
const CapabilityUncertaintyPattern =
  /(不确定.*(工具|能力)|不知道.*(工具|能力)|需要哪个工具|用什么工具|哪些工具|复杂(任务|问题|场景)|意外情况|异常情况|uncertain|not\s+sure|which\s+tool|what\s+tool|complex\s+(task|problem)|unexpected|edge\s+case)/i

type ToolSpaceBootstrapDecisionKind = 'none' | 'preload' | 'discover'

interface ToolSpaceBootstrapState {
  lastDecisionFingerprint?: string
  forcedDiscoveryCount?: number
  suppressedUntilTurn?: number
}

interface ToolSpaceBootstrapDecision {
  kind: ToolSpaceBootstrapDecisionKind
  reason?: string
}

interface ToolSpaceForcedToolChoice {
  type: 'tool'
  toolName: 'tool_find' | 'tool_map'
}

interface ToolSpaceBootstrapPlannerInput {
  messages: ModelMessage[]
  currentVisibleToolNames: readonly string[]
  enabledToolCategories: readonly ToolCategoryId[]
  allowedToolCategories?: readonly ToolCategoryId[]
  hasWorkspaceRoot?: boolean
  turn?: number
  state?: ToolSpaceBootstrapState
}

interface ToolSpaceBootstrapPlan {
  decision: ToolSpaceBootstrapDecision
  pageInCategories: ToolCategoryId[]
  pageInTools: string[]
  forcedToolChoice: Nullable<ToolSpaceForcedToolChoice>
  internalReminder: Nullable<string>
  nextState: ToolSpaceBootstrapState
}

interface IntentDomainMatch {
  id: 'workspace' | 'browser' | 'office' | 'web' | 'memory' | 'unknown'
  categories: ToolCategoryId[]
  requiresDiscovery: boolean
}

function normalizeIntentText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function isLowSignalMessage(text: string): boolean {
  const normalized = normalizeIntentText(text)
  return !normalized || GreetingOnlyPattern.test(normalized)
}

function hasCategoryAccess(
  categoryId: ToolCategoryId,
  allowedToolCategories?: readonly ToolCategoryId[]
): boolean {
  return !allowedToolCategories || allowedToolCategories.includes(categoryId)
}

function addCategory(
  categories: Set<ToolCategoryId>,
  categoryId: ToolCategoryId,
  allowedToolCategories?: readonly ToolCategoryId[]
): void {
  if (hasCategoryAccess(categoryId, allowedToolCategories)) {
    categories.add(categoryId)
  }
}

function detectIntentDomains(
  text: string,
  allowedToolCategories?: readonly ToolCategoryId[]
): IntentDomainMatch[] {
  const domains: IntentDomainMatch[] = []
  const workspaceCategories = new Set<ToolCategoryId>()

  if (WorkspaceInspectPattern.test(text)) {
    addCategory(workspaceCategories, 'workspace-inspect', allowedToolCategories)
  }
  if (WorkspaceEditPattern.test(text)) {
    addCategory(workspaceCategories, 'workspace-inspect', allowedToolCategories)
    addCategory(workspaceCategories, 'workspace-edit', allowedToolCategories)
  }
  if (WorkspaceExecutePattern.test(text)) {
    addCategory(workspaceCategories, 'workspace-inspect', allowedToolCategories)
    addCategory(workspaceCategories, 'workspace-execute', allowedToolCategories)
  }
  if (workspaceCategories.size > 0) {
    domains.push({
      id: 'workspace',
      categories: [...workspaceCategories],
      requiresDiscovery: true,
    })
  }

  if (BrowserPattern.test(text)) {
    domains.push({ id: 'browser', categories: [], requiresDiscovery: true })
  }
  if (OfficePattern.test(text)) {
    domains.push({ id: 'office', categories: [], requiresDiscovery: true })
  }
  if (WebKnowledgePattern.test(text)) {
    domains.push({ id: 'web', categories: [], requiresDiscovery: true })
  }
  if (MemoryKnowledgePattern.test(text)) {
    domains.push({ id: 'memory', categories: [], requiresDiscovery: true })
  }
  if (domains.length === 0 && CapabilityUncertaintyPattern.test(text)) {
    domains.push({ id: 'unknown', categories: [], requiresDiscovery: true })
  }

  return domains
}

function resolveDiscoveryTool(domains: readonly IntentDomainMatch[]): 'tool_find' | 'tool_map' {
  return domains.length >= 2 || domains.some((domain) => domain.id === 'unknown')
    ? 'tool_map'
    : 'tool_find'
}

function buildFingerprint(input: {
  kind: ToolSpaceBootstrapDecisionKind
  forcedToolName: Nullable<string>
  intentText: string
}): string {
  const toolPart = input.forcedToolName ?? 'none'
  return `${input.kind}:${toolPart}:${input.intentText.truncate(80)}`
}

function shouldSuppressForcedDiscovery(input: {
  fingerprint: string
  state?: ToolSpaceBootstrapState
  turn?: number
}): boolean {
  if (
    isNumber(input.state?.suppressedUntilTurn) &&
    isNumber(input.turn) &&
    input.turn < input.state!.suppressedUntilTurn!
  ) {
    return true
  }

  return (
    input.state?.lastDecisionFingerprint === input.fingerprint &&
    (input.state?.forcedDiscoveryCount ?? 0) >= MaxForcedDiscoveryPerFingerprint
  )
}

function buildNextState(input: {
  fingerprint: string
  forced: boolean
  suppressed: boolean
  state?: ToolSpaceBootstrapState
}): ToolSpaceBootstrapState {
  if (!input.forced || input.suppressed) {
    return {
      ...input.state,
      lastDecisionFingerprint: input.fingerprint,
    }
  }

  const previousCount =
    input.state?.lastDecisionFingerprint === input.fingerprint
      ? input.state?.forcedDiscoveryCount ?? 0
      : 0

  return {
    ...input.state,
    lastDecisionFingerprint: input.fingerprint,
    forcedDiscoveryCount: previousCount + 1,
  }
}

function markToolSpaceBootstrapDiscoverySatisfied(
  state: ToolSpaceBootstrapState
): ToolSpaceBootstrapState {
  if (!state.lastDecisionFingerprint) {
    return state
  }

  return {
    ...state,
    forcedDiscoveryCount: Math.max(
      state.forcedDiscoveryCount ?? 0,
      MaxForcedDiscoveryPerFingerprint
    ),
  }
}

function buildDiscoveryReminder(input: {
  toolName: 'tool_find' | 'tool_map'
  intentText: string
  pageInCategories: readonly ToolCategoryId[]
  complex: boolean
}): string {
  const categoryText = input.pageInCategories.length
    ? `已预换入候选类别：${input.pageInCategories.join('、')}。`
    : '当前不自动换入高风险或需用户动作的类别。'
  const scopeText = input.complex
    ? '这是跨域或多能力任务，先建立全局工具地图。'
    : '这是需要工具空间确认的任务，先查候选工具页。'

  return [
    `[系统] ContextOS 工具空间启动：${scopeText}`,
    categoryText,
    `本轮必须先调用 ${input.toolName}，availability 使用 "all"，query/筛选依据最近用户意图：${input.intentText}。`,
    '不要在未确认工具页状态、依赖和 schema 前直接用现有工具凑答案。',
  ].join('\n')
}

function planToolSpaceBootstrap(input: ToolSpaceBootstrapPlannerInput): ToolSpaceBootstrapPlan {
  const latestUserText = extractLatestUserText(input.messages)
  const intentText = normalizeIntentText(latestUserText ?? '')
  const emptyState: ToolSpaceBootstrapState = input.state ?? {}

  if (isLowSignalMessage(intentText)) {
    return {
      decision: { kind: 'none' },
      pageInCategories: [],
      pageInTools: [],
      forcedToolChoice: null,
      internalReminder: null,
      nextState: emptyState,
    }
  }

  const domains = detectIntentDomains(intentText, input.allowedToolCategories)
  const pageInCategories = [
    ...new Set(
      domains
        .flatMap((domain) => domain.categories)
        .filter((categoryId) => !input.enabledToolCategories.includes(categoryId))
    ),
  ]

  if (domains.isEmpty && pageInCategories.isEmpty) {
    return {
      decision: { kind: 'none' },
      pageInCategories: [],
      pageInTools: [],
      forcedToolChoice: null,
      internalReminder: null,
      nextState: emptyState,
    }
  }

  const hasDiscoveryNeed =
    domains.some((domain) => domain.requiresDiscovery) || pageInCategories.length > 0
  const requestedDiscoveryTool = hasDiscoveryNeed ? resolveDiscoveryTool(domains) : null
  const discoveryToolVisible =
    requestedDiscoveryTool && input.currentVisibleToolNames.includes(requestedDiscoveryTool)
  const forcedToolChoice =
    requestedDiscoveryTool && discoveryToolVisible && KernelDiscoveryTools.has(requestedDiscoveryTool)
      ? ({ type: 'tool', toolName: requestedDiscoveryTool } satisfies ToolSpaceForcedToolChoice)
      : null
  const decisionKind: ToolSpaceBootstrapDecisionKind = forcedToolChoice ? 'discover' : 'preload'
  const fingerprint = buildFingerprint({
    kind: decisionKind,
    forcedToolName: forcedToolChoice?.toolName ?? null,
    intentText,
  })
  const suppressed = shouldSuppressForcedDiscovery({
    fingerprint,
    state: input.state,
    turn: input.turn,
  })
  const effectiveForcedToolChoice = suppressed ? null : forcedToolChoice
  const effectiveDecisionKind: ToolSpaceBootstrapDecisionKind = effectiveForcedToolChoice
    ? 'discover'
    : pageInCategories.length > 0
      ? 'preload'
      : 'none'
  const complex = domains.length >= 2 || domains.some((domain) => domain.id === 'unknown')

  return {
    decision: {
      kind: effectiveDecisionKind,
      reason: effectiveForcedToolChoice
        ? complex
          ? 'complex-multi-domain-discovery'
          : 'intent-discovery'
        : pageInCategories.length > 0
          ? 'intent-preload'
          : undefined,
    },
    pageInCategories,
    pageInTools: [],
    forcedToolChoice: effectiveForcedToolChoice,
    internalReminder: effectiveForcedToolChoice
      ? buildDiscoveryReminder({
          toolName: effectiveForcedToolChoice.toolName,
          intentText,
          pageInCategories,
          complex,
        })
      : null,
    nextState: buildNextState({
      fingerprint,
      forced: !!forcedToolChoice,
      suppressed,
      state: input.state,
    }),
  }
}

export { planToolSpaceBootstrap }
export { markToolSpaceBootstrapDiscoverySatisfied }
export type {
  ToolSpaceBootstrapDecision,
  ToolSpaceBootstrapPlan,
  ToolSpaceBootstrapPlannerInput,
  ToolSpaceBootstrapState,
}
