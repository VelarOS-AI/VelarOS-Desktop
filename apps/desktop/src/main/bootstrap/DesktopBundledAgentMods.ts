import {
  BrowserModId,
  createBrowserBundledModDefinition,
} from '@velaros-ai/browser/composition/mod'
import { createDevelopmentBundledModDefinition } from '@velaros-ai/development/composition'
import { createGameBundledModDefinition } from '@velaros-ai/game/composition/mod'
import { GameModId } from '@velaros-ai/game/contracts'
import { createProjectBundledModDefinition } from '@velaros-ai/project/composition'
import { createSystemBundledModDefinition } from '@velaros-ai/system/composition'

import {
  type DesktopConfigurableBundledModId,
  DesktopConfigurableBundledModIds,
  listPublishedDesktopOptionalModIds,
} from '@shared/mods/DesktopModReleaseProfile'
import { PetModId } from '@shared/pet/PetMod'

import { createAgentEnginesBundledModDefinition } from '../agent/engines/AgentEnginesMod'
import { createWebAgentBridgeBundledModDefinition } from '../external-agent/WebAgentBridgeMod'
import { createPetBundledModDefinition } from '../pet/PetMod'
import type { DesktopBundledAgentModDefinition } from '../storage/kernel/AgentModPackStore'

type BundledModFactory = () => DesktopBundledAgentModDefinition

const RequiredBundledModFactories: readonly BundledModFactory[] = [
  createSystemBundledModDefinition,
  createProjectBundledModDefinition,
  createDevelopmentBundledModDefinition,
  createAgentEnginesBundledModDefinition,
  createWebAgentBridgeBundledModDefinition,
]

/**
 * 可配置 Mod 的工厂闭集与 shared 发布闭集必须逐项同构；显式映射让新增 Mod 缺配置时编译失败。
 */
const OptionalBundledModFactories: Record<DesktopConfigurableBundledModId, BundledModFactory> = {
  [BrowserModId]: createBrowserBundledModDefinition,
  [GameModId]: createGameBundledModDefinition,
  [PetModId]: createPetBundledModDefinition,
}

/**
 * 随发行版交付但允许普通用户在 Mods 页启停的官方 Mod。
 *
 * Browser 是内置实验工作区：仍由 release-mods.json 控制是否进入产物、仍走同一 Mod 装载链，
 * 但不在 Mods 页露出。Game / Pet 才是用户可见的官方可选能力。
 */
const DesktopUserControllableBundledModIds: ReadonlySet<string> = new Set([GameModId, PetModId])

interface DesktopBundledAgentModSelection {
  readonly bundledPacks: readonly DesktopBundledAgentModDefinition[]
  readonly optionalBundledModIds: ReadonlySet<string>
  /** 正式版保留身份但不交付的官方 Mod；安装器不得用同 id 的磁盘 pack 绕回。 */
  readonly unpublishedBundledModIds: ReadonlySet<string>
}

/**
 * 创建本次进程唯一的随包 Mod 集合。
 *
 * DEV 为了继续开发而装入全部可选 Mod；打包应用只装 release-mods.json 发布位为 true 的集合。
 * 两种形态都由同一个可配置闭集派生，不在 Composition 里维护第二份名单。
 */
export function createDesktopBundledAgentModSelection(options: {
  includeUnpublishedOptionalMods: boolean
}): DesktopBundledAgentModSelection {
  const publishedIds = new Set(listPublishedDesktopOptionalModIds())
  const includedOptionalIds = options.includeUnpublishedOptionalMods
    ? DesktopConfigurableBundledModIds
    : DesktopConfigurableBundledModIds.filter((id) => publishedIds.has(id))
  const unpublishedIds = options.includeUnpublishedOptionalMods
    ? []
    : DesktopConfigurableBundledModIds.filter((id) => !publishedIds.has(id))

  return {
    bundledPacks: [
      ...RequiredBundledModFactories.map((createDefinition) => createDefinition()),
      ...includedOptionalIds.map((id) => OptionalBundledModFactories[id]()),
    ],
    optionalBundledModIds: new Set(
      includedOptionalIds.filter((id) => DesktopUserControllableBundledModIds.has(id))
    ),
    unpublishedBundledModIds: new Set(unpublishedIds),
  }
}
