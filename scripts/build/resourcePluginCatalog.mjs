// 用途：资源插件发布版本的单一来源；预构建远端检查与各平台打包共用。
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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
    id: 'cloakbrowser',
    dir: 'cloakbrowser',
    buildScript: 'scripts/build/packageCloakBrowserResources.mjs',
    version: '0.3.32',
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
    id: 'airjelly-injector',
    dir: 'airjelly-injector',
    buildScript: 'scripts/build/packageAirJellyInjectorResources.mjs',
    version: '0.1.0',
  },
  {
    id: 'web-agent-bridge',
    dir: 'web-agent-bridge',
    buildScript: 'scripts/build/packageWebAgentBridgeResources.mjs',
    version: '0.8.0',
  },
]

async function resolvePluginVersion(plugin) {
  if (plugin.version) return plugin.version
  const manifestPath = rootRequire.resolve(`${plugin.packageName}/package.json`)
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
