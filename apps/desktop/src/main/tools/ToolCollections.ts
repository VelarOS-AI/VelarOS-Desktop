import type { AgentModSurfaceSnapshot } from '@velaros-ai/agent'
import type { ToolCategoryId } from '@velaros-ai/agent/protocol'
import { computerTools } from '@velaros-ai/computer/tools'
import { AppError } from '@velaros-ai/core/error'
import { memoryTools } from '@velaros-ai/memory'
import { knowledgeTools } from '@velaros-ai/memory/knowledge'
import { officeTools } from '@velaros-ai/office/tools'

import { expandToolSpaceCategoryList } from '@shared/capabilities/DesktopToolSpacePolicy'

import {
  agentControlTools,
  contextControlTools,
  interactionTools,
  planningTools,
} from './collections/builtin/Collection'
import { petButlerTools } from './collections/builtin/PetButler.tool'
import {
  scheduledTaskManagementTools,
  scheduledTaskProposalTools,
} from './collections/builtin/ScheduledTask.tool'
import { richOutputTools } from './collections/richOutput/Collection'
import { widgetTools } from './collections/Widget.tool'
import { isComputerUseRuntimeReady } from './computerUseReadiness'
import { structureToolDescriptionsForCategory } from './ToolDescription'
import type { ToolContext, VelaTool } from './ToolTypes'

type AnyVelaTool = VelaTool<any>
type ToolCollection = Record<string, AnyVelaTool>

/**
 * 桌面控制（computer-control）是插件式能力，运行态可用需同时满足三件事：
 *   1. 用户显式开启 `computer-use` 提示词 feature（授权意图）；
 *   2. Computer Use 插件已安装并启用（带 venv 的平台包能解析到）；
 *   3. 系统权限齐备（macOS 屏幕录制 + 辅助功能）。
 * 任一不满足就给每个 computer 工具的 isAvailable 判否——整类不进运行态目录，
 * 发现层显示为需用户动作、tooling:replace 拒绝自助启用，模型看不到也不会空转撞错。
 */
function gateComputerControlCollection(collection: ToolCollection): ToolCollection {
  return Object.fromEntries(
    Object.entries(collection).map(([name, tool]) => [
      name,
      {
        ...tool,
        hideWhenUnavailable: true,
        isAvailable: (ctx: ToolContext) =>
          ctx.codingSession.hasPromptFeatureAccess('computer-use') && isComputerUseRuntimeReady(),
      },
    ])
  )
}

/**
 * 内置工具归属的唯一事实来源。
 *
 * 角色 allow-list、类别查询、工具面板统计都会从这个 map 派生，新增工具时应优先
 * 放到这里对应类别，而不是在其他模块手写重复映射。
 */
const ToolCollectionsByCategory = {
  /** 工具面换入、子 Agent 派发、后台作业收束。 */
  'agent-control': agentControlTools,
  /** 上下文召回/蒸馏与长期约束。 */
  context: contextControlTools,
  /** 目标、计划与方案评审。 */
  planning: planningTools,
  /** 用户交互与结构化产出。 */
  interaction: {
    ...interactionTools,
    ...widgetTools,
    ...richOutputTools,
  },
  /** 桌宠管家专属（isAvailable 按 pet: 会话前缀门控，普通会话不可见）。 */
  pet: petButlerTools,
  // Web 工具携带产品注入的 ProviderScriptRegistry，由 BuiltinProvider 在装配时创建。
  web: {},
  // 浏览器七页工具全部由 bundled-official 的 browser mod 注册；这里只登记类别身份，
  // 停用 mod 就整体消失（`isKnownToolCategoryId` 要认得这些 id 才让 mod 声明落地）。
  browser: {},
  'browser-core': {},
  'browser-session': {},
  'browser-observe': {},
  'browser-network': {},
  'browser-events': {},
  'browser-files': {},
  'browser-advanced': {},
  // Runtime tools arrive through the bundled-official game mod. Keep the category
  // catalog empty here so disabling the mod removes the executable registrations.
  game: {},
  // 远程能力节点的工具在连上目标机器后才知道，由 Desktop 原生连接运行时动态投影进来；
  // 这里只登记类别身份，断开主机就整体消失。
  'remote-host': {},
  memory: memoryTools,
  knowledge: knowledgeTools,
  office: officeTools,
  system: {},
  'system-files': {},
  'system-execution': {},
  'system-processes': {},
  'system-desktop': {},
  'computer-control': gateComputerControlCollection(computerTools),
  // 提案入口与管理入口同属定时任务这一个使用场景：模型换入 scheduling 就能提议、列出、改、删。
  scheduling: structureToolDescriptionsForCategory(
    { ...scheduledTaskProposalTools, ...scheduledTaskManagementTools },
    'scheduling'
  ),
  /** 虚拟 bundle：由 Space recipe 展开为 Project 的三个职责包。 */
  project: {},
  'project-files': {},
  'project-changes': {},
  'project-execution': {},
  'development-code': {},
} satisfies Record<ToolCategoryId, ToolCollection>

/**
 * 这个字符串是不是已注册的工具类别。
 *
 * mod 清单里的 `contributes.tools[].categoryId` 是自由字符串（协议层只保证 trim 过），
 * 落进注册表前必须收窄——写错一个字母就该报诊断，而不是静默变成一个没人认识的类别、
 * 于是所有按类别把门的判定（空间隔离 / 会话授权 / 设置页分组）全部失灵。
 */
function isKnownToolCategoryId(value: string): value is ToolCategoryId {
  return Object.hasOwn(ToolCollectionsByCategory, value)
}

/** 先为每个类别建 Set，后续扫描工具集合时避免重名工具重复进入列表。 */
const ToolCategoryNameSets = Object.fromEntries(
  Object.keys(ToolCollectionsByCategory).map((categoryId) => [categoryId, new Set<string>()])
) as Record<ToolCategoryId, Set<string>>

// 扫描所有集合，按最终类别把工具名收集起来。
Object.entries(ToolCollectionsByCategory).forEach(([categoryId, tools]) => {
  Object.keys(tools).forEach((toolName) => {
    ToolCategoryNameSets[categoryId as ToolCategoryId].add(toolName)
  })
})
ToolCategoryNameSets.web.add('web:search')
ToolCategoryNameSets.web.add('web:read')

/** category -> 排序后的 toolName 列表，保证 UI/日志输出稳定。 */
const ToolCategoryToolNames = Object.fromEntries(
  Object.entries(ToolCategoryNameSets).map(([categoryId, toolNames]) => [
    categoryId,
    [...toolNames].sort(),
  ])
) as Record<ToolCategoryId, string[]>

/** toolName -> category 的反向索引，运行时可快速定位某个工具所属类别。 */
const ToolCategoryByName = new Map<string, ToolCategoryId>()
Object.entries(ToolCategoryToolNames).forEach(([categoryId, toolNames]) => {
  toolNames.forEach((toolName) => {
    ToolCategoryByName.set(toolName, categoryId as ToolCategoryId)
  })
})

let modToolNames = new Set<string>()

let remoteHostToolNames = new Set<string>()

/**
 * 远程工具的实体名只有连上节点后才知道；把动态目录写回类别索引，保证主 Agent、子 Agent、
 * 无人值守 Agent 的按类别换入都能解析到同一批真实工具。它不是 Mod surface 的一部分。
 */
function setRemoteHostToolCatalog(toolNames: readonly string[]): void {
  for (const toolName of remoteHostToolNames) {
    ToolCategoryNameSets['remote-host'].delete(toolName)
    if (ToolCategoryByName.get(toolName) === 'remote-host') ToolCategoryByName.delete(toolName)
  }

  remoteHostToolNames = new Set(toolNames)
  for (const toolName of remoteHostToolNames) {
    ToolCategoryNameSets['remote-host'].add(toolName)
    ToolCategoryByName.set(toolName, 'remote-host')
  }
  ToolCategoryToolNames['remote-host'] = [...ToolCategoryNameSets['remote-host']].sort()
}

/** 用 Mod Loader 的原子 Surface 更新类别目录；不保留被停用 mod 的旧工具名。 */
function setAgentModToolCatalog(surface: AgentModSurfaceSnapshot): void {
  for (const toolName of modToolNames) ToolCategoryByName.delete(toolName)
  for (const categoryId of Object.keys(ToolCategoryToolNames)) {
    ToolCategoryToolNames[categoryId] = ToolCategoryToolNames[categoryId].filter(
      (toolName) => !modToolNames.has(toolName)
    )
  }

  modToolNames = new Set(Object.keys(surface.tools))
  for (const [toolName, categoryId] of Object.entries(surface.toolCategoryByName)) {
    const names = ToolCategoryToolNames[categoryId] ?? []
    if (!names.includes(toolName)) names.push(toolName)
    names.sort()
    ToolCategoryToolNames[categoryId] = names
    ToolCategoryByName.set(toolName, categoryId)
  }
}

/** provider 注册内置工具时使用的扁平集合列表。 */
const AllToolCollections = Object.entries(ToolCollectionsByCategory).map(([categoryId, tools]) => ({
  categoryId: categoryId as ToolCategoryId,
  tools,
}))

/** 获取工具类别；如果映射缺失直接抛错，提醒开发者更新 ToolCollectionsByCategory。 */
function getToolCategoryId(toolName: string): ToolCategoryId {
  const categoryId = ToolCategoryByName.get(toolName)
  if (!categoryId) {
    throw new AppError('VALIDATION', `Missing tool category mapping for "${toolName}"`, undefined, {
      toolName,
    })
  }

  return categoryId
}

/** 汇总多个类别下的工具名，用于角色授权和子 Agent 工具裁剪。 */
function getToolNamesForCategories(categories: ToolCategoryId[]): string[] {
  const toolNames = new Set<string>()

  expandToolSpaceCategoryList(categories).forEach((categoryId) => {
    for (const toolName of ToolCategoryToolNames[categoryId] ?? []) {
      toolNames.add(toolName)
    }
  })

  return [...toolNames]
}

export {
  AllToolCollections,
  getToolCategoryId,
  getToolNamesForCategories,
  isKnownToolCategoryId,
  setAgentModToolCatalog,
  setRemoteHostToolCatalog,
  ToolCategoryToolNames,
}
