#!/usr/bin/env bun
// 用途：发布门禁——严格解析 Desktop 官方可选 Mod 发布清单，并守住纯身份目录
// 与 bundled pack 工厂目录的进程边界，阻止未知、缺失或非布尔配置进入产物。
import { readFileSync } from 'node:fs'
import {
  DesktopConfigurableBundledModIds,
  desktopModReleaseProfile,
  listPublishedDesktopOptionalModIds,
} from '../../src/shared/mods/DesktopModReleaseProfile.ts'

import { AgentEnginesModId } from '../../src/mods/agent-engines/index.ts'
import { BrowserModId } from '../../src/mods/browser/index.ts'
import { CliConnectorsModId } from '../../src/mods/cli-connectors/index.ts'
import { createDesktopBundledAgentModSelection } from '../../src/mods/catalog.ts'
import { DesktopOfficialModIds } from '../../src/mods/identityCatalog.ts'
import { WebAgentBridgeModId } from '../../src/mods/web-agent-bridge/index.ts'
import { WebSearchModId } from '../../src/mods/web-search/index.ts'
import { ImageGenerationModId } from '../../src/mods/image-generation/index.ts'
import { VideoGenerationModId } from '../../src/mods/video-generation/index.ts'

const publishedIds = listPublishedDesktopOptionalModIds(desktopModReleaseProfile)
const excludedIds = DesktopConfigurableBundledModIds.filter((id) => !publishedIds.includes(id))

console.log('desktopModReleaseProfile: Desktop 官方可选 Mod 发布清单有效')
console.log(`  发布：${publishedIds.join(', ') || '无'}`)
console.log(`  排除：${excludedIds.join(', ') || '无'}`)

const developmentSelection = createDesktopBundledAgentModSelection({
  includeUnpublishedOptionalMods: true,
})
const bundledIds = new Set(developmentSelection.bundledPacks.map((pack) => pack.id))
if (
  bundledIds.size !== DesktopOfficialModIds.length ||
  DesktopOfficialModIds.some((id) => !bundledIds.has(id))
) {
  throw new Error('identityCatalog 与 bundled pack/release catalog 必须同构')
}
if (!bundledIds.has(BrowserModId) || !bundledIds.has(AgentEnginesModId)) {
  throw new Error('Browser 与外部 Agent 引擎必须作为内置 Mod 进入构建图')
}
if (developmentSelection.optionalBundledModIds.has(BrowserModId)) {
  throw new Error('Browser 是隐藏的内置实验 Mod，不能在 Mods 页成为用户可选项')
}
const userManagedRequiredModIds = [
  WebSearchModId,
  ImageGenerationModId,
  VideoGenerationModId,
  CliConnectorsModId,
  AgentEnginesModId,
  WebAgentBridgeModId,
]
for (const modId of userManagedRequiredModIds) {
  if (!developmentSelection.optionalBundledModIds.has(modId)) {
    throw new Error(`${modId} 是用户级外部接入能力，必须在 Mods 页可见可停`)
  }
}

const identityCatalogSource = readFileSync(
  new URL('../../src/mods/identityCatalog.ts', import.meta.url),
  'utf8'
)
const identityImports = [...identityCatalogSource.matchAll(/from\s+['"]([^'"]+)['"]/gu)].map(
  (match) => match[1]
)
for (const specifier of identityImports) {
  if (!/(?:\/manifest|\/main|\/renderer|^\.\/catalog$)/u.test(specifier)) continue
  throw new Error(`identityCatalog 不得导入跨环境实现：${specifier}`)
}
const rendererCatalogSource = readFileSync(
  new URL('../../src/mods/rendererCatalog.tsx', import.meta.url),
  'utf8'
)
if (/from\s+['"]\.\/catalog['"]/u.test(rendererCatalogSource)) {
  throw new Error('rendererCatalog 不得导入 bundled catalog，否则会把 manifest/main bindings 拖入 Web 构建')
}
if (!rendererCatalogSource.includes("from './identityCatalog'")) {
  throw new Error('rendererCatalog 必须从 identityCatalog 读取环境中立官方身份')
}

console.log(`  同构：${DesktopOfficialModIds.length} 个官方 Mod 的 identity / bundled catalog 一致`)
console.log('  隔离：renderer 只经 identityCatalog 校验身份，不导入 bundled catalog')
console.log(
  `  露面：Browser 保持内部；用户级外部接入 Mod 可管理（${userManagedRequiredModIds.join(', ')}）`
)
