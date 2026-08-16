import {
  type AgentModSurfaceSnapshot,
  type AgentRuntimeCapabilityPorts,
  type AgentSurfaceProfile,
  type AgentSurfaceProfileProvider,
  type DeriveSurfaceRunPolicyInput,
  type ResolveAgentSurfaceInput,
  type SubAgentTypeDescriptor,
  type SubAgentTypeProvider,
  type TeamModelRoutingPort,
} from '@velaros-ai/agent'
import type {
  AgentSurfaceId,
  ToolCategoryDefinition,
  ToolCategoryId,
} from '@velaros-ai/agent/protocol'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'
import type { ModelRuntimeComposition } from '@velaros-ai/model/node'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { resolveWorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  filterDesktopPromptFeaturesForScope,
  getDesktopToolCategoriesForPromptFeatures,
} from '@shared/capabilities/DesktopPromptFeatures'
import {
  AllDesktopToolCategoryIds,
  canUseToolCategoryInSpace,
  expandToolSpaceCategoryList,
  getDefaultToolCategoriesForSpace,
  isVelarToolFreeSpace,
  SharedControlPlaneCategoryIds,
} from '@shared/capabilities/DesktopToolSpacePolicy'

import { getToolNamesForCategories, ToolCategoryToolNames } from '../tools/ToolCollections'

import {
  expandDesktopAgentSurfaceAllowedCategories,
  filterDesktopAgentSurfaceCategories,
} from './DesktopAgentSurfaceCategories'
import { hasProjectWorkspace, resolveDesktopToolResidency } from './DesktopToolResidency'
import { DesktopWorkspaceIntentClassifier } from './DesktopWorkspaceIntentClassifier'
import { DesktopWorkspacePromptContributor } from './DesktopWorkspacePromptContributor'

/**
 * 「这个空间有项目工作区吗」——查 descriptor 的 `binding` 语义，不按空间枚举判等。
 *
 * 空间可组装（宪章 §2）：新增绑根空间自动继承项目类别的可用性判定，本文件零改动。
 * 改回 `space === Project` 会让每个新空间都要来这里补一笔，正是棘轮要清掉的形状。
 */
/**
 * 子 agent 派发的空间前提：绑项目根（派工需要共同的写作用域）**且**该空间确实注入 Velar 工具。
 * 后半条不是冗余——`agent:dispatch` 本身就是 Velar 工具，工具零注入的空间里根本派不出去。
 */
function allowsSubAgentsInSpace(space: WorkspaceSpaceKind): boolean {
  return hasProjectWorkspace(space) && !isVelarToolFreeSpace(space)
}

function category(
  id: ToolCategoryId,
  label: string,
  description: string,
  domain: string,
  defaultState: ToolCategoryDefinition['toolOs']['defaultState'] = 'loadable'
): ToolCategoryDefinition {
  return { id, label, description, toolOs: { domain, defaultState } }
}

const DesktopToolCategories: readonly ToolCategoryDefinition[] = [
  category('agent-control', 'Agent control', '工具面换入、子 Agent 派发与后台作业收束。', 'agent', 'resident'),
  category('context', 'Context', '上下文召回、蒸馏与长期约束管理。', 'agent', 'resident'),
  category('planning', 'Planning', '目标、计划与方案评审。', 'agent', 'resident'),
  category('interaction', 'Interaction', '用户确认、提问、动作卡、通知与产物导出。', 'agent', 'resident'),
  category('pet', 'Pet butler', '桌宠管家专属操控工具。', 'agent', 'resident'),
  category('web', 'Web', '公开网页搜索与读取。', 'network'),
  category('browser', 'Browser', '浏览器能力集合。', 'browser'),
  category('game', 'Game', '声明式游戏工程编辑、运行、观察与输入验证。', 'game'),
  category('memory', 'Memory', '长期记忆检索与管理。', 'memory'),
  category('knowledge', 'Knowledge', '知识库检索与索引。', 'knowledge'),
  category('office', 'Office', '文档、表格、演示和 PDF 产物。', 'office'),
  category('system', 'System', '系统能力集合。', 'system'),
  category('system-files', 'System files', '有界系统文件操作。', 'system'),
  category('system-execution', 'System execution', '受治理的系统命令执行。', 'system'),
  category('system-processes', 'System processes', '进程、端口和后台任务。', 'system'),
  category('system-desktop', 'System desktop', '跨平台桌面打开操作。', 'system'),
  category('computer-control', 'Computer', '屏幕观察与原生输入控制。', 'computer'),
  category(
    'remote-host',
    'Remote host',
    '在已配对的另一台机器上执行的工具（跨机调用，不作用于本机）。',
    'remote-host'
  ),
  category('scheduling', 'Scheduling', '后台定时任务管理。', 'scheduler'),
  category('project', 'Project', '项目能力集合。', 'project'),
  category('project-files', 'Project files', '有界读取、列举和正文搜索。', 'project'),
  category('project-changes', 'Project changes', '原子项目编辑和回滚。', 'project'),
  category('project-execution', 'Project execution', '受治理的项目命令执行。', 'project'),
  category('development-code', 'Code intelligence', '结构化代码查询。', 'development'),
]

/** 跨空间控制面 + 联网这一份 capability 扩展带的类别集合（`velaros.desktop.general`）。 */
const SharedControlPlaneExtensionCategoryIds = new Set<ToolCategoryId>([
  ...SharedControlPlaneCategoryIds,
  'web',
])

function createDesktopAgentCapabilityPorts(
  isGameModActive: () => boolean = () => false,
  getModSurface: () => Nullable<AgentModSurfaceSnapshot> = () => null
): AgentRuntimeCapabilityPorts {
  const extensions: AgentRuntimeCapabilityPorts['extensions'] = [
    {
      descriptor: {
        id: 'velaros.desktop.general',
        toolNames: getToolNamesForCategories([...SharedControlPlaneCategoryIds, 'web']),
        categories: DesktopToolCategories.filter(({ id }) =>
          SharedControlPlaneExtensionCategoryIds.has(id)
        ),
      },
    },
    {
      descriptor: {
        id: 'velaros.project',
        toolNames: getToolNamesForCategories([
          'project-files',
          'project-changes',
          'project-execution',
          'development-code',
        ]),
        categories: DesktopToolCategories.filter(({ id }) =>
          [
            'project',
            'project-files',
            'project-changes',
            'project-execution',
            'development-code',
          ].includes(id)
        ),
      },
    },
    {
      descriptor: {
        id: 'velaros.browser',
        toolNames: getToolNamesForCategories(['browser']),
        categories: DesktopToolCategories.filter(({ id }) => id === 'browser'),
      },
    },
    {
      descriptor: {
        id: 'velaros.system',
        toolNames: getToolNamesForCategories(['system']),
        categories: DesktopToolCategories.filter(({ id }) =>
          [
            'system',
            'system-files',
            'system-execution',
            'system-processes',
            'system-desktop',
          ].includes(id)
        ),
      },
    },
    ...([
      'game',
      'memory',
      'knowledge',
      'office',
      'computer-control',
      'remote-host',
      'scheduling',
    ] as const).map(
      (categoryId) => ({
        descriptor: {
          id: `velaros.${categoryId}`,
          get toolNames() {
            return [...ToolCategoryToolNames[categoryId]]
          },
          categories: DesktopToolCategories.filter(({ id }) => id === categoryId),
        },
      })
    ),
  ]
  return {
    get extensions() {
      const surface = getModSurface()
      const modExtensions = (surface?.spaces ?? []).map((space) => ({
        descriptor: {
          id: space.boundCapabilityIds?.[0] ?? `velaros.space.${space.id}`,
          toolNames: [...(space.residentToolNames ?? [])],
          categories: (space.toolCategoryIds ?? []).flatMap((categoryId) => {
            const definition = surface?.toolCategories[categoryId]
            return definition ? [definition] : []
          }),
        },
      }))
      const merged = new Map(extensions.map((extension) => [extension.descriptor.id, extension]))
      for (const extension of modExtensions) merged.set(extension.descriptor.id, extension)
      if (!isGameModActive()) merged.delete('velaros.game')
      return [...merged.values()]
    },
    scopePolicy: {
      resolveScopeId: (facts) => resolveWorkspaceSpaceKind(facts.scopeId),
      decideCategory: (categoryId, facts) => {
        if (categoryId === 'game' && !isGameModActive())
          return {
            allowed: false,
            reasonCode: 'mod-disabled',
            message: '游戏能力尚未启用。',
          }
        const activeSpace = resolveWorkspaceSpaceKind(facts.scopeId)
        const surface = getModSurface()
        const modCategoryIds = new Set(Object.keys(surface?.toolCategories ?? {}))
        if (modCategoryIds.has(categoryId)) {
          const recipe = surface?.spaces.find((space) => space.id === activeSpace)
          const allowed = recipe?.toolCategoryIds?.includes(categoryId) === true
          return allowed
            ? { allowed: true }
            : {
                allowed: false,
                reasonCode: 'scope-denied',
                message: `能力类别 ${categoryId} 不属于当前 ${activeSpace} 空间配方。`,
              }
        }
        const decision = canUseToolCategoryInSpace(categoryId, {
          activeSpace,
          hasProjectWorkspace: hasProjectWorkspace(activeSpace),
        })
        return decision.allowed
          ? { allowed: true }
          : {
              allowed: false,
              reasonCode: decision.reason ?? 'scope-denied',
              message: `能力类别 ${categoryId} 不属于当前 ${activeSpace} 作用域。`,
            }
      },
      expandCategoryIds: expandToolSpaceCategoryList,
      getDefaultCategoryIds: (facts) => {
        const scope = resolveWorkspaceSpaceKind(facts.scopeId)
        const surface = getModSurface()
        const modCategoryIds = new Set(Object.keys(surface?.toolCategories ?? {}))
        const staticDefaults = getDefaultToolCategoriesForSpace(scope).filter(
          (categoryId) => !modCategoryIds.has(categoryId)
        )
        const recipeCategories =
          surface?.spaces.find((space) => space.id === scope)?.toolCategoryIds ?? []
        return [...new Set([...staticDefaults, ...recipeCategories])].filter(
          (categoryId) => categoryId !== 'game' || isGameModActive()
        )
      },
      getResidency: (facts) => {
        const scope = resolveWorkspaceSpaceKind(facts.scopeId)
        const surface = getModSurface()
        return resolveDesktopToolResidency({
          scope,
          isGameModActive: isGameModActive(),
          modSurface: surface,
          getToolNamesForCategories: (categoryIds) => getToolNamesForCategories([...categoryIds]),
        })
      },
    },
    delegationPolicy: {
      blockedToolNames: [
        'agent:dispatch',
        'agent:run_workflow',
        'goal:create',
        'goal:update',
        'plan:update',
        'interaction:confirm',
        'interaction:show_action_cards',
        'job:read_output',
        'job:wait',
        'job:cancel',
      ],
    },
    promptContributors: [DesktopWorkspacePromptContributor],
    intentClassifiers: [DesktopWorkspaceIntentClassifier],
  }
}

const ChatProfile: AgentSurfaceProfile = {
  id: 'chat',
  toolPolicy: {
    baseCategories: SharedControlPlaneCategoryIds,
    allowedCategories: AllDesktopToolCategoryIds,
    includePromptFeatureCategories: true,
    restoreApprovedCategories: true,
  },
  allowSubAgents: true,
}

/**
 * 这里曾经还有一个 `browser-control` 档（2026-08-05 删）。
 *
 * 它从未生效：`resolve` 按 `agentSurfaceId` 取档，而浏览器空间的聊天走 ChatPage、不传
 * 该字段，恒落 chat 档；点名它的只有 browser mod manifest 的 `surfaceProfileId`，
 * 而那个字段全仓零消费。于是同一个问题有两份互相矛盾的答案：档里写「浏览器空间可用 web
 * 检索、不许派子 agent」，空间策略里写「web 在浏览器空间禁用」，两位作者都不知道自己那份
 * 没生效。**surface 不是空间的轴**——surface 答「谁在调用」（聊天 / 定时任务 / 外部 agent），
 * 空间答「在哪儿干活」，一个定时任务完全可以跑在浏览器空间里，硬把两轴合一就得二选一。
 * 工具面唯一权威因此收在 `DesktopToolSpacePolicy`（空间轴）+ mod 空间配方，surface 只保留
 * 真正按调用方分档的三件事。manifest 侧的 `surfaceProfileId: 'browser-control'` 同批删除。
 */
/**
 * 无人值守运行档（定时任务 / 问题库修复 / 桌宠管家共用）。
 *
 * id 曾是 `'scheduled-task'`（2026-08-06 正名）：三个消费者里只有一个是定时任务，另外两个借壳，
 * 于是所有按 surface 分流的观测/提示词/策略都把它们统计成定时任务。surface 答的是「谁在调用」，
 * 这三者的共同答案是「无人值守的无头执行」——工具面权威在
 * `agent/unattended/UnattendedTaskToolPolicy`，与本档成对读。
 */
const UnattendedSurfaceProfile: AgentSurfaceProfile = {
  id: 'unattended',
  toolPolicy: {
    baseCategories: SharedControlPlaneCategoryIds,
    allowedCategories: [
      ...SharedControlPlaneCategoryIds,
      'web',
      'browser',
      'office',
      'remote-host',
      'system',
      'project-files',
      'project-changes',
      'project-execution',
    ],
    includePromptFeatureCategories: true,
    restoreApprovedCategories: false,
    hiddenToolNames: ['agent:dispatch', 'agent:run_workflow'],
  },
  allowSubAgents: false,
}

const DesktopSurfaceProfiles = new Map<AgentSurfaceId, AgentSurfaceProfile>([
  [ChatProfile.id, ChatProfile],
  [UnattendedSurfaceProfile.id, UnattendedSurfaceProfile],
])

function uniqueCategories(categories: readonly ToolCategoryId[]): ToolCategoryId[] {
  return [...new Set(categories)]
}

function filterCategoriesForScope(
  categories: readonly ToolCategoryId[],
  scope: WorkspaceSpaceKind,
  allowedCategories: LooseOptional<readonly ToolCategoryId[]>,
  isGameModActive: () => boolean
): ToolCategoryId[] {
  return filterDesktopAgentSurfaceCategories({
    categories,
    scope,
    allowedCategories,
    isGameModActive: isGameModActive(),
  })
}

/** Desktop 的产品 Surface 策略；不含 Workbench 语义。 */
class DesktopAgentSurfaceProfileProvider implements AgentSurfaceProfileProvider {
  public constructor(private readonly isGameModActive: () => boolean = () => false) {}

  public resolve(input: ResolveAgentSurfaceInput): AgentSurfaceProfile {
    const surfaceId = input.agentSurfaceId ?? 'chat'
    return DesktopSurfaceProfiles.get(surfaceId) ?? ChatProfile
  }

  public deriveRunPolicy(input: DeriveSurfaceRunPolicyInput) {
    const activeSpace = resolveWorkspaceSpaceKind(input.declaredScope)
    const allowedCategories = input.profile.toolPolicy.allowedCategories
    const promptFeatures = input.profile.toolPolicy.includePromptFeatureCategories
      ? filterDesktopPromptFeaturesForScope(input.promptFeatures, activeSpace)
      : []
    const defaultCategories = getDefaultToolCategoriesForSpace(activeSpace).filter(
      (categoryId) => categoryId !== 'game' || this.isGameModActive()
    )
    const restoredApprovedCategories = input.profile.toolPolicy.restoreApprovedCategories
      ? filterCategoriesForScope(
          input.previousApprovedCategories,
          activeSpace,
          allowedCategories,
          this.isGameModActive
        )
      : []
    const initialToolCategories = uniqueCategories(
      filterCategoriesForScope(
        [
          ...input.profile.toolPolicy.baseCategories,
          ...defaultCategories,
          ...getDesktopToolCategoriesForPromptFeatures(promptFeatures),
          ...restoredApprovedCategories,
        ],
        activeSpace,
        allowedCategories,
        this.isGameModActive
      )
    )

    return {
      activeSpace,
      initialToolCategories,
      initialActiveToolCategories: initialToolCategories.filter(
        (categoryId) => !restoredApprovedCategories.includes(categoryId)
      ),
      initialPromptFeatures: promptFeatures,
      restoredApprovedCategories,
      allowedToolCategories: expandDesktopAgentSurfaceAllowedCategories(allowedCategories),
      allowSubAgents: input.profile.allowSubAgents && allowsSubAgentsInSpace(activeSpace),
    }
  }
}

/**
 * 只读档的安全边界文案。
 *
 * 内置只读类型（explore / verify / review）与 mod 贡献的只读类型共用同一份：宿主强制追加，
 * 贡献方的提示词替代不了、删不掉（`ModSubAgentTypeProvider` 的既有铁律）。
 */
const ReadonlyWorkspaceBoundary =
  '只读边界：不得创建、修改、删除或移动项目文件；命令仅用于观察，返回证据和建议。'

/** 项目写租约作用域：拿到编辑能力的子 agent 一律领这把租约（写路径串行化的单一名字）。 */
const ProjectMutateLeaseScope = 'project-mutate'

const DesktopSubAgentDescriptors: readonly SubAgentTypeDescriptor[] = [
  {
    id: 'explore',
    workerType: 'scout',
    roleId: 'operator',
    routeCategory: 'scout',
    workerPhase: 'researching',
    toolCategories: ['project-files', 'web', 'development-code', ...SharedControlPlaneCategoryIds],
    toolNames: [],
    resourceLeaseScope: null,
    readonlyDefault: true,
    promptAppend: `只读探索：快速搜索、阅读和归纳代码结构。\n${ReadonlyWorkspaceBoundary}`,
  },
  {
    id: 'edit',
    workerType: 'coder',
    roleId: 'coder',
    routeCategory: 'writer',
    workerPhase: 'executing',
    toolCategories: [
      'project-files',
      'project-changes',
      'project-execution',
      'development-code',
      ...SharedControlPlaneCategoryIds,
    ],
    toolNames: [],
    resourceLeaseScope: ProjectMutateLeaseScope,
    readonlyDefault: false,
    promptAppend: null,
  },
  {
    id: 'verify',
    workerType: 'verifier',
    roleId: 'coder',
    routeCategory: 'verifier',
    workerPhase: 'verifying',
    toolCategories: ['project-files', 'project-execution', ...SharedControlPlaneCategoryIds],
    toolNames: [],
    // `resourceLeaseScope: null` 是**判决不是遗漏**（2026-07-30 复核）：早期设计让 verify 与 edit
    // 共享写租约以保证串行，那个前提是 verify 会写盘；现在它的类别里根本没有 project-changes，
    // 加上 readonlyDefault 与提示词边界，它写不了盘。只读者持写锁只会白白阻塞真正的写者。
    resourceLeaseScope: null,
    readonlyDefault: true,
    promptAppend: `验证模式：运行能证明结果的检查并报告命令证据；不要修改项目文件。\n${ReadonlyWorkspaceBoundary}`,
  },
  {
    id: 'general',
    workerType: 'synthesizer',
    roleId: 'chat',
    routeCategory: 'synthesizer',
    workerPhase: 'executing',
    toolCategories: [...SharedControlPlaneCategoryIds, 'web', 'project-files'],
    toolNames: [],
    resourceLeaseScope: null,
    readonlyDefault: false,
    promptAppend: null,
  },
  {
    id: 'browser',
    workerType: 'browser',
    roleId: 'browser',
    routeCategory: 'browser',
    workerPhase: 'executing-tool',
    toolCategories: ['browser', 'web', ...SharedControlPlaneCategoryIds],
    toolNames: [],
    resourceLeaseScope: null,
    readonlyDefault: false,
    promptAppend: null,
  },
  {
    id: 'shell',
    workerType: 'executor',
    roleId: 'operator',
    routeCategory: 'writer',
    workerPhase: 'executing-tool',
    toolCategories: ['project-files', 'project-execution', ...SharedControlPlaneCategoryIds],
    toolNames: [],
    resourceLeaseScope: null,
    readonlyDefault: false,
    promptAppend: '专注终端和命令执行；改动必须最小且可解释。',
  },
  {
    id: 'review',
    workerType: 'verifier',
    roleId: 'coder',
    routeCategory: 'verifier',
    workerPhase: 'verifying',
    toolCategories: ['project-files', 'development-code', ...SharedControlPlaneCategoryIds],
    toolNames: [],
    resourceLeaseScope: null,
    readonlyDefault: true,
    promptAppend: `代码审查模式：按严重度报告 findings，不修改文件。\n${ReadonlyWorkspaceBoundary}`,
  },
]

const DesktopSubAgentTypeIds = DesktopSubAgentDescriptors.map(({ id }) => id)

function isDesktopSubAgentTypeId(id: string): boolean {
  return DesktopSubAgentTypeIds.includes(id)
}

class DesktopSubAgentTypeProvider implements SubAgentTypeProvider {
  public readonly defaultTypeId = 'general'
  private readonly byId = new Map(
    DesktopSubAgentDescriptors.map((descriptor) => [descriptor.id, descriptor])
  )

  public listDescriptors(): readonly SubAgentTypeDescriptor[] {
    return DesktopSubAgentDescriptors
  }

  public getDescriptor(id: string): Nullable<SubAgentTypeDescriptor> {
    return this.byId.get(id) ?? null
  }
}

/** 把 Desktop 当前模型选择适配成 Kernel 的同步团队路由端口。 */
function createDesktopTeamModelRoutingPort(
  modelRuntime: ModelRuntimeComposition
): TeamModelRoutingPort {
  return {
    resolve: ({ selection, workerType, category }) => {
      const record = asRecord(selection)
      const providerId =
        typeof record?.provider === 'string' && record.provider.trim() ? record.provider : 'unknown'
      const model =
        typeof record?.model === 'string' && record.model.trim() ? record.model : 'unknown'
      return {
        runtimeOverride: {
          provider: modelRuntime.agentModelRuntime.createAgentProvider(selection),
          providerId,
          model,
        },
        trace: { source: 'desktop-current-selection', workerType, category, providerId, model },
      }
    },
  }
}

export {
  AllDesktopToolCategoryIds,
  createDesktopAgentCapabilityPorts,
  createDesktopTeamModelRoutingPort,
  DesktopAgentSurfaceProfileProvider,
  DesktopSubAgentTypeProvider,
  isDesktopSubAgentTypeId,
  ProjectMutateLeaseScope,
  ReadonlyWorkspaceBoundary,
}
