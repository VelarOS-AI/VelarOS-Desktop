import type { ToolCategoryId } from '@velaros-ai/agent/protocol'

import {
  getSpaceDescriptor,
  type SpaceBinding,
  type SpaceToolScope,
} from './DesktopCapabilityScopeDescriptors'
import { WorkspaceSpaceKind as Scope, type WorkspaceSpaceKind } from './DesktopCapabilityScopes'

type ToolSpaceCategoryScope = 'shared' | 'system' | 'project' | 'browser' | 'game' | 'virtual'
type ToolSpaceCategoryTier = 'resident' | 'space-base' | 'space-extension' | 'on-demand'
type ToolSpaceCategoryDenyReason =
  'space-mismatch' | 'space-denied' | 'missing-project-workspace' | 'virtual-category'

interface ToolSpaceCategoryRule {
  categoryId: ToolCategoryId
  scope: ToolSpaceCategoryScope
  tier: ToolSpaceCategoryTier
  defaultIn?: readonly WorkspaceSpaceKind[]
  deniedIn?: readonly WorkspaceSpaceKind[]
  expandsTo?: readonly ToolCategoryId[]
  requiresProjectRoot?: boolean
  parentCategoryId?: ToolCategoryId
  /**
   * **客居**空间的绑定形态：类别的家在 `scope`，但在这些形态的空间里额外开放为 on-demand。
   *
   * 与 `defaultIn` 的分工是这条规则的全部意义：客居 = **可用不默认**。`isCategoryDefaultForSpace`
   * 只认「空间拥有该 scope」，所以客居类别永远进不了默认档，只能由模型 `tooling:map` 按名换入。
   *
   * 判据刻意是**绑定形态**而不是空间枚举：与本文件 {@link isCategoryScopeOwnedBySpace} 的项目档
   * 同一条判决——「有没有一个可写的根」是描述符声明的事实，新增绑根空间不该再改一次这张表。
   */
  guestInSpaceBindings?: readonly SpaceBinding[]
}

interface ToolSpaceRuntimeState {
  activeSpace: WorkspaceSpaceKind
  hasProjectWorkspace: boolean
}

interface ToolSpaceCategoryDecision {
  allowed: boolean
  reason: Nullable<ToolSpaceCategoryDenyReason>
}

interface GetDefaultToolCategoriesForSpaceOptions {
  includeShared?: boolean
}

const ProjectBundleMemberIds: ToolCategoryId[] = [
  'project-files',
  'project-changes',
  'project-execution',
]
const ProjectBundleMemberIdSet = new Set<ToolCategoryId>(ProjectBundleMemberIds)
const SystemBundleMemberIds: ToolCategoryId[] = [
  'system-files',
  'system-execution',
  'system-processes',
  'system-desktop',
]

/**
 * 跨空间控制面分类：从前那个 34 个工具的 `general` 拆出来的四页。
 *
 * 拆分判据是**使用场景**，不是实现文件：一次 `tooling:map` 换入应当拿到「够干完一件事」
 * 的一小撮工具（4–8 个），而不是把工具面、上下文治理、计划、交互一次性灌进目录。
 * 跨场景需求走一次 pageIn 传多页——协议本来就收数组，不需要新机制。
 *
 * 四页都是 `shared` + `resident`：与从前的 `general` 逐字同档，拆分只改**换入粒度**，
 * 不改「哪个空间能拿到它们」。真正的每轮 schema 由 `ResidentControlToolNames` 钉，
 * 类别只负责准入（`CapabilityRunPlanner` 的类别换入 = 准入不驻留）。
 */
const SharedControlCategoryIds: ToolCategoryId[] = [
  'agent-control',
  'context',
  'planning',
  'interaction',
]

/** 桌宠管家专属页；工具本身按 `pet:` 会话前缀门控，普通会话看不到。 */
const PetCategoryId: ToolCategoryId = 'pet'

/**
 * 从前 `general` 覆盖的全部跨空间分类。
 *
 * 凡是过去写 `'general'` 的清单（surface profile 的 baseCategories、角色类别、子 agent 类型）
 * 一律换成这一份，行为逐字不变——包括桌宠页：它从前也在 `general` 里，掉出去会让
 * 桌宠会话的角色工具面直接少掉五个工具。
 */
const SharedControlPlaneCategoryIds: ToolCategoryId[] = [
  ...SharedControlCategoryIds,
  PetCategoryId,
]

/** 所有 Agent 都可按需换入、但不常驻每轮提示词的共享能力。 */
const SharedAgentOnDemandCategoryIds: ToolCategoryId[] = ['remote-host']

/**
 * 浏览器职责分类：`browser` 从一个 41 工具的巨类拆成七页（真身在
 * `@velaros-ai/browser` 的 mod 贡献里，这里只登记空间归属规则）。
 *
 * `browser` 这个 id 保留成**虚拟 bundle**（与 `system` / `project` 同形）：
 * 清单站点仍可写一个 `browser` 表达「整套浏览器能力」，由 `expandsTo` 展开成七页。
 */
/**
 * 浏览器七页在**绑根空间**（project / game）的客居档：可用、不常驻、不默认。
 *
 * 缺口是真的：项目空间此前一个浏览器工具都拿不到，唯一的取网口 `web:read` 只回正文文本，
 * 不能截图也不能点击——「起服务，打开 localhost:3000 看看渲染对不对」这件前端最高频的事
 * 在产品里跨不过去。真身声明在 `@velaros-ai/browser` 的 mod 贡献（`availableInSpaces`），
 * 这里是同一条判决在壳内静态表上的镜像，免得设置页与运行期给出相反答案。
 */
const BrowserGuestSpaceBindings: readonly SpaceBinding[] = ['root']

const BrowserBundleMemberIds: ToolCategoryId[] = [
  'browser-core',
  'browser-session',
  'browser-observe',
  'browser-network',
  'browser-events',
  'browser-files',
  'browser-advanced',
]

const ToolSpaceConcreteCategoryOrder: ToolCategoryId[] = [
  ...SharedControlCategoryIds,
  'web',
  ...SharedAgentOnDemandCategoryIds,
  PetCategoryId,
  ...BrowserBundleMemberIds,
  'game',
  'memory',
  'knowledge',
  'office',
  ...SystemBundleMemberIds,
  'computer-control',
  'scheduling',
  ...ProjectBundleMemberIds,
  'development-code',
]

/**
 * Desktop 产品组装策略。
 *
 * Kernel 只接触不透明的能力和类别标识；各独立能力在此声明允许暴露的 Desktop 表面。
 */
const ToolSpaceCategoryRules: Record<ToolCategoryId, ToolSpaceCategoryRule> = {
  'agent-control': {
    categoryId: 'agent-control',
    scope: 'shared',
    tier: 'resident',
  },
  context: {
    categoryId: 'context',
    scope: 'shared',
    tier: 'resident',
  },
  planning: {
    categoryId: 'planning',
    scope: 'shared',
    tier: 'resident',
  },
  interaction: {
    categoryId: 'interaction',
    scope: 'shared',
    tier: 'resident',
  },
  pet: {
    categoryId: 'pet',
    scope: 'shared',
    tier: 'resident',
  },
  web: {
    categoryId: 'web',
    scope: 'shared',
    tier: 'on-demand',
    defaultIn: [Scope.System],
    // 浏览器空间**不再**禁用 web 检索（2026-08-05 裁决）：检索是浏览任务的自然前置，
    // 禁掉之后模型要查一条资料只能真开一个搜索引擎页面去爬——慢十倍，且正好撞上登录/验证墙。
    // 仍是 on-demand：浏览器空间的默认档是浏览器主回路，检索按需换入。
  },
  'remote-host': {
    categoryId: 'remote-host',
    scope: 'shared',
    tier: 'on-demand',
  },
  browser: {
    categoryId: 'browser',
    scope: 'virtual',
    tier: 'space-base',
    expandsTo: BrowserBundleMemberIds,
  },
  'browser-core': {
    categoryId: 'browser-core',
    scope: 'browser',
    tier: 'space-base',
    parentCategoryId: 'browser',
    guestInSpaceBindings: BrowserGuestSpaceBindings,
  },
  'browser-session': {
    categoryId: 'browser-session',
    scope: 'browser',
    tier: 'space-base',
    parentCategoryId: 'browser',
    guestInSpaceBindings: BrowserGuestSpaceBindings,
  },
  'browser-observe': {
    categoryId: 'browser-observe',
    scope: 'browser',
    tier: 'space-base',
    parentCategoryId: 'browser',
    guestInSpaceBindings: BrowserGuestSpaceBindings,
  },
  'browser-network': {
    categoryId: 'browser-network',
    scope: 'browser',
    tier: 'space-base',
    parentCategoryId: 'browser',
    guestInSpaceBindings: BrowserGuestSpaceBindings,
  },
  'browser-events': {
    categoryId: 'browser-events',
    scope: 'browser',
    tier: 'space-base',
    parentCategoryId: 'browser',
    guestInSpaceBindings: BrowserGuestSpaceBindings,
  },
  'browser-files': {
    categoryId: 'browser-files',
    scope: 'browser',
    tier: 'space-base',
    parentCategoryId: 'browser',
    guestInSpaceBindings: BrowserGuestSpaceBindings,
  },
  'browser-advanced': {
    categoryId: 'browser-advanced',
    scope: 'browser',
    tier: 'space-base',
    parentCategoryId: 'browser',
    guestInSpaceBindings: BrowserGuestSpaceBindings,
  },
  game: {
    categoryId: 'game',
    scope: 'game',
    tier: 'space-base',
  },
  memory: {
    categoryId: 'memory',
    scope: 'shared',
    tier: 'on-demand',
  },
  knowledge: {
    categoryId: 'knowledge',
    scope: 'shared',
    tier: 'on-demand',
  },
  office: {
    categoryId: 'office',
    scope: 'system',
    tier: 'space-extension',
    parentCategoryId: 'system',
  },
  system: {
    categoryId: 'system',
    scope: 'virtual',
    tier: 'space-base',
    expandsTo: SystemBundleMemberIds,
  },
  'system-files': {
    categoryId: 'system-files',
    scope: 'system',
    tier: 'space-base',
    parentCategoryId: 'system',
  },
  'system-execution': {
    categoryId: 'system-execution',
    scope: 'system',
    tier: 'space-base',
    parentCategoryId: 'system',
  },
  'system-processes': {
    categoryId: 'system-processes',
    scope: 'system',
    tier: 'space-base',
    parentCategoryId: 'system',
  },
  'system-desktop': {
    categoryId: 'system-desktop',
    scope: 'system',
    tier: 'space-base',
    parentCategoryId: 'system',
  },
  'computer-control': {
    categoryId: 'computer-control',
    scope: 'system',
    tier: 'space-extension',
    parentCategoryId: 'system',
  },
  scheduling: {
    categoryId: 'scheduling',
    // shared 而非 system：project/browser 空间本就支持定时任务（isUnattendedRunSupportedSpace），
    // 提案与管理入口不该只剩系统空间——归位 schedule:propose 时的配套裁决（2026-08-05）。
    scope: 'shared',
    tier: 'space-extension',
    parentCategoryId: 'system',
  },
  project: {
    categoryId: 'project',
    scope: 'virtual',
    tier: 'space-base',
    expandsTo: ProjectBundleMemberIds,
    requiresProjectRoot: true,
  },
  'project-files': {
    categoryId: 'project-files',
    scope: 'project',
    tier: 'space-base',
    requiresProjectRoot: true,
    parentCategoryId: 'project',
  },
  'project-changes': {
    categoryId: 'project-changes',
    scope: 'project',
    tier: 'space-base',
    requiresProjectRoot: true,
    parentCategoryId: 'project',
  },
  'project-execution': {
    categoryId: 'project-execution',
    scope: 'project',
    tier: 'space-base',
    requiresProjectRoot: true,
    parentCategoryId: 'project',
  },
  'development-code': {
    categoryId: 'development-code',
    scope: 'project',
    tier: 'space-extension',
    requiresProjectRoot: true,
    parentCategoryId: 'project',
  },
}

/** Desktop 壳认识的完整工具类别目录；设置、Agent 文件和运行策略共用这一份身份集合。 */
const AllDesktopToolCategoryIds = Object.keys(ToolSpaceCategoryRules) as ToolCategoryId[]

/**
 * 类别档为**空集**的空间工具档。
 *
 * `engine` 空间的执行体是外部 agent（自带工具、自管上下文），Velar 侧一个类别都不注入——
 * 包括 `shared` 常驻档。判定入口一票否决而不是给每条规则补 `deniedIn`：后者要求每个新增类别
 * 都记得排除 engine，忘一次就是「Velar 工具零注入」这条判决的静默破口。
 *
 * 与 {@link ToolSpaceCategoryScope} 的关系：那个联合里**刻意没有** `engine` 成员——没有任何
 * 类别归 engine 所有，所以「空集」不需要一张空表来表达，只需要这道门。
 */
const VelarToolFreeSpaceToolScopes: ReadonlySet<SpaceToolScope> = new Set<SpaceToolScope>([
  'engine',
])

function isVelarToolFreeSpace(space: WorkspaceSpaceKind): boolean {
  return VelarToolFreeSpaceToolScopes.has(getSpaceDescriptor(space).toolScope)
}

function getToolSpaceCategoryRule(categoryId: ToolCategoryId): ToolSpaceCategoryRule {
  return ToolSpaceCategoryRules[categoryId]
}

/** 这条类别归属的作用域是否受空间约束；共享档与虚拟 bundle 不受约束。 */
function isCategoryScopeBoundToSpace(scope: ToolSpaceCategoryScope): boolean {
  return scope !== 'shared' && scope !== 'virtual'
}

/**
 * 这条类别归属是否属于当前空间。
 *
 * **项目档按空间描述符的绑定形态判「是否绑根」，不按空间枚举判等**（判决，别改回去）：
 * 项目类工具（文件读写、命令执行、代码索引）的真实前提是「有一个可写的项目根」，
 * 而哪些空间绑根是描述符声明的事实。判等的后果在游戏空间实锤过——它同样绑根，却一个文件
 * 与命令工具都拿不到；而游戏工具自己的说明写着「玩法代码仍用工作区编辑工具」，语义编辑器
 * 新增场景时给的自救提示也是「先用工作区工具创建场景文件」。两边直接矛盾，
 * 「让模型建一个能跑的游戏」在该空间里物理不可能。
 *
 * 其余档各自对齐描述符声明的工具档轴。外部引擎空间同样绑根，但两个判定入口都先过
 * 工具零注入空间的一票否决，不受本函数影响。
 */
function isCategoryScopeOwnedBySpace(
  scope: ToolSpaceCategoryScope,
  space: WorkspaceSpaceKind
): boolean {
  const descriptor = getSpaceDescriptor(space)
  if (scope === 'project') return descriptor.binding === 'root'
  return descriptor.toolScope === scope
}

/**
 * 这条类别是否**客居**于当前空间（非家空间，但按绑定形态额外开放）。
 *
 * 与 {@link isCategoryScopeOwnedBySpace} 严格分家：拥有 ⇒ 可用且可默认；客居 ⇒ 只可用。
 * 两者混成一个判定会把「按名换入」退化成「整族默认常驻」，那正是拆七页要避免的事。
 */
function isCategoryGuestInSpace(
  rule: ToolSpaceCategoryRule,
  space: WorkspaceSpaceKind
): boolean {
  return !!rule.guestInSpaceBindings?.includes(getSpaceDescriptor(space).binding)
}

function uniqueToolCategories(categories: readonly ToolCategoryId[]): ToolCategoryId[] {
  return [...new Set(categories)]
}

function expandToolSpaceCategoryList(categories: readonly ToolCategoryId[]): ToolCategoryId[] {
  const result: ToolCategoryId[] = []
  const seen = new Set<ToolCategoryId>()

  for (const categoryId of categories) {
    const rule = getToolSpaceCategoryRule(categoryId)
    const expandedCategories = rule.expandsTo ?? [categoryId]
    for (const expandedCategoryId of expandedCategories) {
      if (seen.has(expandedCategoryId)) continue
      seen.add(expandedCategoryId)
      result.push(expandedCategoryId)
    }
  }

  return result
}

function isProjectBundleMemberCategory(categoryId: ToolCategoryId): boolean {
  return ProjectBundleMemberIdSet.has(categoryId)
}

function collapseToolSpaceCategoryList(categories: readonly ToolCategoryId[]): ToolCategoryId[] {
  const result: ToolCategoryId[] = []
  const seen = new Set<ToolCategoryId>()

  for (const categoryId of categories) {
    const collapsedCategoryId = isProjectBundleMemberCategory(categoryId) ? 'project' : categoryId
    if (seen.has(collapsedCategoryId)) continue
    seen.add(collapsedCategoryId)
    result.push(collapsedCategoryId)
  }

  return result
}

function canUseToolCategoryInSpace(
  categoryId: ToolCategoryId,
  state: ToolSpaceRuntimeState
): ToolSpaceCategoryDecision {
  if (isVelarToolFreeSpace(state.activeSpace)) return { allowed: false, reason: 'space-denied' }

  const rule = getToolSpaceCategoryRule(categoryId)
  if (rule.deniedIn?.includes(state.activeSpace)) return { allowed: false, reason: 'space-denied' }
  if (rule.requiresProjectRoot && !state.hasProjectWorkspace)
    return { allowed: false, reason: 'missing-project-workspace' }
  if (rule.scope === 'virtual') return { allowed: false, reason: 'virtual-category' }

  if (
    isCategoryScopeBoundToSpace(rule.scope) &&
    !isCategoryScopeOwnedBySpace(rule.scope, state.activeSpace) &&
    !isCategoryGuestInSpace(rule, state.activeSpace)
  )
    return { allowed: false, reason: 'space-mismatch' }
  return { allowed: true, reason: null }
}

/**
 * 暴露面隔离：这个类别在当前运行态下**根本不该出现在工具清单里**。
 *
 * 与 {@link canUseToolCategoryInSpace} 的分工：那个答"能不能用"（带拒绝原因，给诊断用），
 * 这个答"看不看得见"（给 ToolRegistry 剥工具面用）。两者对同一条前提必须给同一个答案——
 * 曾经不是：`requiresProjectRoot` 这一条在"能不能用"侧读运行态 `hasProjectWorkspace`，在
 * "看不看得见"侧却读 descriptor 的 `binding` 声明。于是**绑根空间但根没真的绑上**时（headless
 * 建的无根 Project 会话），Project 工具整族照常暴露：执行根回落到会话 scratch 目录、授权层按
 * executionRoot 覆盖放行，模型以为在改项目文件，实际在改一个隐藏临时目录——**「假装干完了」
 * 比报错坏得多**。判据统一读运行态后，无根即整族隐身；重新绑定由产品和 hook 的项目选择入口
 * 完成，不再为模型保留第二套 root 管理工具。
 */
function isToolCategoryHiddenByWorkspaceIsolation(
  categoryId: ToolCategoryId,
  state: ToolSpaceRuntimeState
): boolean {
  if (isVelarToolFreeSpace(state.activeSpace)) return true

  const rule = getToolSpaceCategoryRule(categoryId)
  if (
    isCategoryScopeBoundToSpace(rule.scope) &&
    !isCategoryScopeOwnedBySpace(rule.scope, state.activeSpace) &&
    !isCategoryGuestInSpace(rule, state.activeSpace)
  )
    return true
  if (rule.requiresProjectRoot && !state.hasProjectWorkspace) return true
  return false
}

function filterToolCategoriesForSpace(
  categories: readonly ToolCategoryId[],
  state: ToolSpaceRuntimeState
): ToolCategoryId[] {
  return expandToolSpaceCategoryList(categories).filter(
    (categoryId) => canUseToolCategoryInSpace(categoryId, state).allowed
  )
}

function isCategoryDefaultForSpace(
  rule: ToolSpaceCategoryRule,
  space: WorkspaceSpaceKind,
  includeShared: boolean
): boolean {
  if (isVelarToolFreeSpace(space)) return false
  if (rule.deniedIn?.includes(space)) return false
  if (rule.defaultIn?.includes(space)) return true
  if (includeShared && rule.scope === 'shared' && rule.tier === 'resident') return true
  return (
    isCategoryScopeBoundToSpace(rule.scope) &&
    isCategoryScopeOwnedBySpace(rule.scope, space) &&
    rule.tier === 'space-base'
  )
}

function getDefaultToolCategoriesForSpace(
  space: WorkspaceSpaceKind,
  options: GetDefaultToolCategoriesForSpaceOptions = {}
): ToolCategoryId[] {
  const includeShared = options.includeShared ?? true
  return uniqueToolCategories(
    ToolSpaceConcreteCategoryOrder.filter((categoryId) =>
      isCategoryDefaultForSpace(getToolSpaceCategoryRule(categoryId), space, includeShared)
    )
  )
}

function getToolCategoriesDisabledBySpaceSwitch(space: WorkspaceSpaceKind): ToolCategoryId[] {
  return ToolSpaceConcreteCategoryOrder.filter(
    (categoryId) =>
      !canUseToolCategoryInSpace(categoryId, {
        activeSpace: space,
        hasProjectWorkspace: getSpaceDescriptor(space).binding === 'root',
      }).allowed
  )
}

function toolCategoryRequiresProjectRoot(categoryId: ToolCategoryId): boolean {
  return !!getToolSpaceCategoryRule(categoryId).requiresProjectRoot
}

export {
  AllDesktopToolCategoryIds,
  BrowserBundleMemberIds,
  canUseToolCategoryInSpace,
  collapseToolSpaceCategoryList,
  expandToolSpaceCategoryList,
  filterToolCategoriesForSpace,
  getDefaultToolCategoriesForSpace,
  getToolCategoriesDisabledBySpaceSwitch,
  getToolSpaceCategoryRule,
  isProjectBundleMemberCategory,
  isToolCategoryHiddenByWorkspaceIsolation,
  isVelarToolFreeSpace,
  ProjectBundleMemberIds,
  SharedAgentOnDemandCategoryIds,
  SharedControlCategoryIds,
  SharedControlPlaneCategoryIds,
  SystemBundleMemberIds,
  toolCategoryRequiresProjectRoot,
  ToolSpaceCategoryRules,
}
export type {
  GetDefaultToolCategoriesForSpaceOptions,
  ToolSpaceCategoryDecision,
  ToolSpaceCategoryDenyReason,
  ToolSpaceCategoryRule,
  ToolSpaceCategoryScope,
  ToolSpaceCategoryTier,
  ToolSpaceRuntimeState,
}
