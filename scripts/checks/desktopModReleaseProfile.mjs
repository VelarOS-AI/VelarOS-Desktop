#!/usr/bin/env bun
// 用途：发布门禁——严格解析 Desktop 官方可选 Mod 发布清单，并守住纯身份目录
// 与 bundled pack 工厂目录的进程边界，阻止未知、缺失或非布尔配置进入产物。
import { existsSync, readFileSync } from 'node:fs'
import {
  DesktopConfigurableBundledModIds,
  desktopModReleaseProfile,
  listPublishedDesktopOptionalModIds,
} from '../../src/shared/mods/DesktopModReleaseProfile.ts'

import { BrowserModId } from '../../src/mods/browser/index.ts'
import { createDesktopBundledAgentModSelection } from '../../src/mods/catalog.ts'
import { DesktopOfficialModIds } from '../../src/mods/identityCatalog.ts'

const publishedIds = listPublishedDesktopOptionalModIds(desktopModReleaseProfile)
const excludedIds = DesktopConfigurableBundledModIds.filter((id) => !publishedIds.includes(id))

console.log('desktopModReleaseProfile: Desktop 官方可选 Mod 发布清单有效')
console.log(`  发布：${publishedIds.join(', ') || '无'}`)
console.log(`  排除：${excludedIds.join(', ') || '无'}`)

const developmentSelection = createDesktopBundledAgentModSelection({
  includeDevelopmentMarketMods: true,
})
const bundledIds = new Set(developmentSelection.bundledPacks.map((pack) => pack.id))
if (
  bundledIds.size !== DesktopOfficialModIds.length ||
  DesktopOfficialModIds.some((id) => !bundledIds.has(id))
) {
  throw new Error('identityCatalog 与 bundled pack/release catalog 必须同构')
}
if (!bundledIds.has(BrowserModId)) throw new Error('Browser 必须进入宿主构建图')

const repositoryRoot = new URL('../../', import.meta.url)
for (const retiredModDirectory of [
  'agent-engines',
  'claude-agent',
  'codex-agent',
  'computer-use',
  'web-agent-bridge',
]) {
  if (existsSync(new URL(`src/mods/${retiredModDirectory}/`, repositoryRoot))) {
    throw new Error(`重复归属回潮：src/mods/${retiredModDirectory} 不得重新出现`)
  }
}
for (const requiredOwnerDirectory of [
  'src/agent-engines/',
  'src/plugins/computeruse/',
  'src/plugins/chatgpt/',
  'src/plugins/lancedb/',
]) {
  if (!existsSync(new URL(requiredOwnerDirectory, repositoryRoot))) {
    throw new Error(`唯一能力 owner 缺失：${requiredOwnerDirectory}`)
  }
}
if (existsSync(new URL('src/mods/memory/main/VectorIndexBackend.ts', repositoryRoot))) {
  throw new Error('重复归属回潮：记忆向量后端必须由 src/plugins/lancedb 注入')
}
const enginePluginContributionSource = readFileSync(
  new URL('../../src/agent-engines/shared/pluginContributions.ts', import.meta.url),
  'utf8'
)
for (const requiredPluginId of ['claude-agent', 'codex-agent']) {
  if (!enginePluginContributionSource.includes(`pluginId: '${requiredPluginId}'`)) {
    throw new Error(`开发引擎插件缺少唯一注册映射：${requiredPluginId}`)
  }
}
if (enginePluginContributionSource.includes("pluginId: 'chatgpt'")) {
  throw new Error('ChatGPT 网页桥不得注册为 Codex 开发引擎')
}

const productionSelection = createDesktopBundledAgentModSelection({
  includeDevelopmentMarketMods: false,
})
if (
  excludedIds.some((id) => productionSelection.bundledModIds.includes(id)) ||
  excludedIds.some((id) => !productionSelection.marketModIds.has(id))
) {
  throw new Error('正式版市场 Mod 不得随包，并且必须进入远端 Mod 市场身份集合')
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
  throw new Error(
    'rendererCatalog 不得导入 bundled catalog，否则会把 manifest/main bindings 拖入 Web 构建'
  )
}
if (!rendererCatalogSource.includes("from './identityCatalog'")) {
  throw new Error('rendererCatalog 必须从 identityCatalog 读取环境中立官方身份')
}

console.log(`  同构：${DesktopOfficialModIds.length} 个官方 Mod 的 identity / bundled catalog 一致`)
console.log('  隔离：renderer 只经 identityCatalog 校验身份，不导入 bundled catalog')
console.log(
  '  单一归属：引擎模型属于 Host；Claude SDK、Codex SDK、ChatGPT 网页桥、Computer Use 与 LanceDB 属于插件'
)
console.log(`  Mod 页：${[...developmentSelection.optionalBundledModIds].join(', ')}`)
console.log(`  远端市场：${[...productionSelection.marketModIds].join(', ') || '无'}`)
