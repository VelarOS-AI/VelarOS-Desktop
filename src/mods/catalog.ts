import { AppError } from '@velaros-ai/core/error'

import { DesktopBuildTimeBundledModCatalogEntries } from '../composition/buildTimeMods/main'
import type { DesktopBundledAgentModDefinition } from '../main/storage/kernel/AgentModPackStore'
import {
  type DesktopConfigurableBundledModId,
  DesktopConfigurableBundledModIds,
  listPublishedDesktopOptionalModIds,
} from '../shared/mods/DesktopModReleaseProfile'

import { AgentEnginesModId, createAgentEnginesBundledModDefinition } from './agent-engines'
import { BrowserModId, createBrowserBundledModDefinition } from './browser'
import { CliConnectorsModId, createCliConnectorsBundledModDefinition } from './cli-connectors'
import { ComputerUseModId, createComputerUseBundledModDefinition } from './computer-use'
import { createFlaggedTasksBundledModDefinition, FlaggedTasksModId } from './flagged-tasks'
import { DesktopOfficialModIds } from './identityCatalog'
import { createImageGenerationBundledModDefinition, ImageGenerationModId } from './image-generation'
import { createMemoryBundledModDefinition, MemoryModId } from './memory'
import { createOfficeBundledModDefinition, OfficeModId } from './office'
import { createProjectBundledModDefinition, ProjectModId } from './project'
import { createScheduledTasksBundledModDefinition, ScheduledTasksModId } from './scheduled-tasks'
import { createSystemBundledModDefinition, SystemModId } from './system'
import { createVideoGenerationBundledModDefinition, VideoGenerationModId } from './video-generation'
import { createWebAgentBridgeBundledModDefinition, WebAgentBridgeModId } from './web-agent-bridge'
import { createWebSearchBundledModDefinition, WebSearchModId } from './web-search'

export { DesktopConfigurableBundledModIds, listPublishedDesktopOptionalModIds }
export type { DesktopConfigurableBundledModId }

type BundledModFactory = () => DesktopBundledAgentModDefinition

/**
 * Desktop 首次使用只展示日常核心能力。
 *
 * 这是产品壳策略，不下放给各 Mod 自己决定：Mod 工厂只描述能力包，是否进入新用户的初始展示面
 * 由 Desktop 统一收口。新增官方 Mod 默认不会进入这里，必须经过产品层明确选择。
 */
export const DesktopFirstUseEnabledModIds = Object.freeze([
  SystemModId,
  ProjectModId,
  MemoryModId,
  BrowserModId,
] as const)

const DesktopOfficialModIdSet: ReadonlySet<string> = new Set(DesktopOfficialModIds)
const DesktopFirstUseEnabledModIdSet: ReadonlySet<string> = new Set(DesktopFirstUseEnabledModIds)

export type DesktopBundledModReleasePolicy = 'required' | 'release-configurable'
export type DesktopBundledModUserVisibility = 'hidden' | 'mods-page'

export interface DesktopBundledModCatalogEntry {
  readonly id: string
  readonly createDefinition: BundledModFactory
  /** required 不受发行清单裁剪；release-configurable 必须在 release-mods.json 显式决定。 */
  readonly releasePolicy: DesktopBundledModReleasePolicy
  /** hidden 仅留给宿主/私有构建基础件；正式官方 Mod 均在 Mods 页可单独启停。 */
  readonly userVisibility: DesktopBundledModUserVisibility
}

const RequiredBundledModCatalog = Object.freeze([
  {
    id: SystemModId,
    createDefinition: createSystemBundledModDefinition,
    releasePolicy: 'required',
    userVisibility: 'mods-page',
  },
  {
    id: ProjectModId,
    createDefinition: createProjectBundledModDefinition,
    releasePolicy: 'required',
    userVisibility: 'mods-page',
  },
  {
    id: FlaggedTasksModId,
    createDefinition: createFlaggedTasksBundledModDefinition,
    releasePolicy: 'required',
    // 停用后建议任务工具与结果卡一起退场。
    userVisibility: 'mods-page',
  },
  {
    id: MemoryModId,
    createDefinition: createMemoryBundledModDefinition,
    releasePolicy: 'required',
    // 停用后不再向 Agent 与设置页暴露记忆能力，已存数据保留。
    userVisibility: 'mods-page',
  },
  {
    id: OfficeModId,
    createDefinition: createOfficeBundledModDefinition,
    releasePolicy: 'required',
    // 停用后 Office 输入栏入口、工具与文档预览贡献一起退场。
    userVisibility: 'mods-page',
  },
  {
    id: ComputerUseModId,
    createDefinition: createComputerUseBundledModDefinition,
    releasePolicy: 'required',
    // 停用后 Computer Use 输入栏入口与工具退场；平台资源仍独立管理。
    userVisibility: 'mods-page',
  },
  {
    id: WebSearchModId,
    createDefinition: createWebSearchBundledModDefinition,
    releasePolicy: 'required',
    // 联网搜索依赖用户选择第三方服务并配置密钥，是明确的用户级能力 Mod，不是宿主基础设施。
    userVisibility: 'mods-page',
  },
  {
    id: ImageGenerationModId,
    createDefinition: createImageGenerationBundledModDefinition,
    releasePolicy: 'required',
    // 第三方图像服务与用户密钥都由用户管理；需要时由用户从 Mods 页开启。
    userVisibility: 'mods-page',
  },
  {
    id: VideoGenerationModId,
    createDefinition: createVideoGenerationBundledModDefinition,
    releasePolicy: 'required',
    // 视频生成同样是外部计费服务，不属于宿主内部基础设施。
    userVisibility: 'mods-page',
  },
  {
    id: CliConnectorsModId,
    createDefinition: createCliConnectorsBundledModDefinition,
    releasePolicy: 'required',
    // 第三方 CLI 的发现、安装与授权由用户决定；标准工具装配仍走 Mod，但必须可见可停。
    userVisibility: 'mods-page',
  },
  {
    id: AgentEnginesModId,
    createDefinition: createAgentEnginesBundledModDefinition,
    releasePolicy: 'required',
    // Claude Code / Codex 是外部执行引擎接入，不属于 Desktop 内部运行基础设施。
    userVisibility: 'mods-page',
  },
  {
    id: WebAgentBridgeModId,
    createDefinition: createWebAgentBridgeBundledModDefinition,
    releasePolicy: 'required',
    // 网页会话桥接依赖外部浏览器扩展与显式配对，是用户管理的外部接入能力。
    userVisibility: 'mods-page',
  },
] satisfies readonly DesktopBundledModCatalogEntry[])

/** 可配置闭集与发布清单的 id 联合逐项同构；新增一端未补另一端会直接编译失败。 */
const ConfigurableBundledModCatalog = Object.freeze({
  [BrowserModId]: {
    id: BrowserModId,
    createDefinition: createBrowserBundledModDefinition,
    releasePolicy: 'release-configurable',
    // Browser 是可裁剪的官方工作区 Mod；当前构建交付时必须可见可停。
    userVisibility: 'mods-page',
  },
  [ScheduledTasksModId]: {
    id: ScheduledTasksModId,
    createDefinition: createScheduledTasksBundledModDefinition,
    releasePolicy: 'release-configurable',
    // 定时任务不是 Desktop 基础设施；开发版可从 Mods 页显式启用，正式发行默认不携带。
    userVisibility: 'mods-page',
  },
} satisfies Record<DesktopConfigurableBundledModId, DesktopBundledModCatalogEntry>)

/** 正式 Desktop 内置 Mod 的唯一具体名单。 */
const DesktopOfficialBundledModCatalog: readonly DesktopBundledModCatalogEntry[] = Object.freeze([
  ...RequiredBundledModCatalog,
  ...DesktopConfigurableBundledModIds.map((id) => ConfigurableBundledModCatalog[id]),
])

const bundledCatalogIds = new Set(DesktopOfficialBundledModCatalog.map(({ id }) => id))
if (
  bundledCatalogIds.size !== DesktopOfficialModIds.length ||
  DesktopOfficialModIds.some((id) => !bundledCatalogIds.has(id))
)
  throw new AppError('VALIDATION', 'Desktop 官方 Mod 的纯身份目录与 bundled pack catalog 不同构。')

/**
 * 当前构建真正携带的 Mod。私有 composition 只在显式构建配置存在时注入；正式空实现不改变发行图。
 */
export const DesktopBundledModCatalog: readonly DesktopBundledModCatalogEntry[] = Object.freeze([
  ...DesktopOfficialBundledModCatalog,
  ...DesktopBuildTimeBundledModCatalogEntries,
])

export interface DesktopBundledAgentModSelection {
  readonly bundledPacks: readonly DesktopBundledAgentModDefinition[]
  /** 与 bundledPacks 同序的环境中立身份；main/renderer 各自据此选择本环境贡献。 */
  readonly bundledModIds: readonly string[]
  /** userVisibility=mods-page 的已交付 Mod 可被普通用户启停；官方 Mod 均属此类。 */
  readonly optionalBundledModIds: ReadonlySet<string>
  /** 正式版保留身份但不交付的官方 Mod；安装器不得用同 id 的磁盘 pack 绕回。 */
  readonly unpublishedBundledModIds: ReadonlySet<string>
  /** 需要接宿主端口的 Mod 身份也由同一个 catalog selection 提供，Composition 不另列名单。 */
  readonly serviceModIds: Readonly<{
    scheduledTasks: typeof ScheduledTasksModId
    webAgentBridge: typeof WebAgentBridgeModId
  }>
}

/**
 * 创建本次进程唯一的随包 Mod 集合。
 *
 * DEV 为了继续开发而装入全部可配置 Mod；打包应用只装 release-mods.json 发布位为 true 的集合。
 * 发布、普通用户可见性和工厂均从同一 catalog entry 派生。
 */
export function createDesktopBundledAgentModSelection(options: {
  includeUnpublishedOptionalMods: boolean
}): DesktopBundledAgentModSelection {
  const publishedIds = new Set<string>(listPublishedDesktopOptionalModIds())
  const includedEntries = DesktopBundledModCatalog.filter(
    ({ id, releasePolicy }) =>
      releasePolicy === 'required' || options.includeUnpublishedOptionalMods || publishedIds.has(id)
  )
  const unpublishedIds = options.includeUnpublishedOptionalMods
    ? []
    : DesktopConfigurableBundledModIds.filter((id) => !publishedIds.has(id))

  return Object.freeze({
    bundledPacks: includedEntries.map(({ id, createDefinition }) => {
      const definition = createDefinition()
      // 私有构建贡献沿用自己的声明；官方产品面只认上方的最小 allow-list。
      const defaultEnabled = DesktopOfficialModIdSet.has(id)
        ? DesktopFirstUseEnabledModIdSet.has(id)
        : definition.defaultEnabled
      return Object.freeze({ ...definition, defaultEnabled })
    }),
    bundledModIds: includedEntries.map(({ id }) => id),
    optionalBundledModIds: new Set(
      includedEntries
        .filter(({ userVisibility }) => userVisibility === 'mods-page')
        .map(({ id }) => id)
    ),
    unpublishedBundledModIds: new Set(unpublishedIds),
    serviceModIds: Object.freeze({
      scheduledTasks: ScheduledTasksModId,
      webAgentBridge: WebAgentBridgeModId,
    }),
  })
}
