#!/usr/bin/env bun
// 用途：发布门禁——严格解析 Desktop 官方可选 Mod 发布清单，阻止未知、缺失或非布尔配置进入产物。
import {
  DesktopConfigurableBundledModIds,
  desktopModReleaseProfile,
  listPublishedDesktopOptionalModIds,
} from '../../apps/desktop/src/shared/mods/DesktopModReleaseProfile.ts'
import { BrowserModId } from '@velaros-ai/browser/core/contracts'
import { GameModId } from '@velaros-ai/game/contracts'

import { AgentEnginesModId } from '../../apps/desktop/src/main/agent/engines/AgentEnginesMod.ts'
import { createDesktopBundledAgentModSelection } from '../../apps/desktop/src/main/bootstrap/DesktopBundledAgentMods.ts'
import { PetModId } from '../../apps/desktop/src/shared/pet/PetMod.ts'

const publishedIds = listPublishedDesktopOptionalModIds(desktopModReleaseProfile)
const excludedIds = DesktopConfigurableBundledModIds.filter((id) => !publishedIds.includes(id))

console.log('desktopModReleaseProfile: Desktop 官方可选 Mod 发布清单有效')
console.log(`  发布：${publishedIds.join(', ') || '无'}`)
console.log(`  排除：${excludedIds.join(', ') || '无'}`)

const developmentSelection = createDesktopBundledAgentModSelection({
  includeUnpublishedOptionalMods: true,
})
const bundledIds = new Set(developmentSelection.bundledPacks.map((pack) => pack.id))
if (!bundledIds.has(BrowserModId) || !bundledIds.has(AgentEnginesModId)) {
  throw new Error('Browser 与外部 Agent 引擎必须作为内置 Mod 进入构建图')
}
if (developmentSelection.optionalBundledModIds.has(BrowserModId)) {
  throw new Error('Browser 是隐藏的内置实验 Mod，不能在 Mods 页成为用户可选项')
}
for (const id of [GameModId, PetModId]) {
  if (!developmentSelection.optionalBundledModIds.has(id)) {
    throw new Error(`${id} 必须保留为用户可见的官方可选 Mod`)
  }
}
console.log('  露面：browser / agent-engines 隐藏，game / pet 用户可见')
