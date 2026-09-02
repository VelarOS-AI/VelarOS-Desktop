// 用途：资源插件发布版本的单一来源；预构建远端检查与各平台打包共用。
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolvePackageManifestPath } from './resourcePackageHelpers.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const rootRequire = createRequire(join(repoRoot, 'package.json'))

const ResourcePlugins = [
  {
    id: 'codegraph',
    dir: 'codegraph',
    buildScript: 'scripts/build/packageCodeGraphResources.mjs',
    packageName: '@colbymchenry/codegraph',
  },
  {
    id: 'markitdown',
    dir: 'markitdown',
    buildScript: 'scripts/build/packageMarkItDownResources.mjs',
    version: '0.1.6',
  },
  {
    id: 'computeruse',
    dir: 'computer-use',
    buildScript: 'scripts/build/packageComputerUseResources.mjs',
    version: '0.1.0',
  },
  {
    id: 'whisper',
    dir: 'whisper',
    buildScript: 'scripts/build/packageWhisperResources.mjs',
    version: '1.8.6',
  },
  {
    id: 'lancedb',
    dir: 'lancedb',
    buildScript: 'scripts/build/packageLanceDbResources.mjs',
    version: '0.27.3',
    runtimePackageName: '@lancedb/lancedb',
  },
  {
    id: 'claude-agent',
    dir: 'claude-agent',
    buildScript: 'scripts/build/packageClaudeAgentResources.mjs',
    version: '0.3.252',
    runtimePackageName: '@anthropic-ai/claude-agent-sdk',
  },
  {
    id: 'codex-agent',
    dir: 'codex-agent',
    buildScript: 'scripts/build/packageCodexAgentResources.mjs',
    packageName: '@openai/codex-sdk',
    runtimePackageName: '@openai/codex-sdk',
  },
  {
    id: 'chatgpt',
    dir: 'chatgpt',
    buildScript: 'scripts/build/packageChatGptPlugin.mjs',
    version: '0.8.3',
  },
]

async function resolvePluginVersion(plugin) {
  if (plugin.version) return plugin.version
  const manifestPath = await resolvePackageManifestPath(plugin.packageName, rootRequire)
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  if (typeof manifest.version !== 'string' || !manifest.version) {
    throw new Error(`${plugin.id} package.json 缺少 version`)
  }
  return manifest.version
}

async function getResourcePluginCatalog() {
  return Promise.all(
    ResourcePlugins.map(async (plugin) => ({
      ...plugin,
      version: await resolvePluginVersion(plugin),
    }))
  )
}

export { ResourcePlugins, getResourcePluginCatalog }
