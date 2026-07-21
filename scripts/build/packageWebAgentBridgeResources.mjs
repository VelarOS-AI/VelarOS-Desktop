#!/usr/bin/env node
// 用途：把官方网页 Agent Chrome 扩展与 provider 脚本打包成平台无关的资源插件。
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ResourcePlugins } from './resourcePluginCatalog.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const plugin = ResourcePlugins.find(({ id }) => id === 'web-agent-bridge')
if (!plugin?.version) throw new Error('web-agent-bridge 版本未配置')

const sourceRoot = join(repoRoot, 'extensions', 'velaros-web-agent')
const extensionManifest = JSON.parse(
  await readFile(join(sourceRoot, 'manifest.json'), 'utf8')
)
if (extensionManifest.manifest_version !== 3 || extensionManifest.version !== plugin.version) {
  throw new Error(
    `Chrome 扩展版本 ${extensionManifest.version ?? 'unknown'} 与插件版本 ${plugin.version} 不一致`
  )
}
const packageRoot = join(
  repoRoot,
  'out',
  'resources',
  plugin.dir,
  '@velaros-internal',
  'web-agent-bridge-runtime'
)

await rm(join(repoRoot, 'out', 'resources', plugin.dir), { recursive: true, force: true })
await mkdir(packageRoot, { recursive: true })
await cp(sourceRoot, join(packageRoot, 'extension'), { recursive: true })
await cp(
  join(repoRoot, 'scripts', 'provider-scripts', 'web-agent-bridge-provider.js'),
  join(packageRoot, 'provider-script.js')
)
await writeFile(
  join(packageRoot, 'package.json'),
  `${JSON.stringify(
    {
      name: '@velaros-internal/web-agent-bridge-runtime',
      version: plugin.version,
      private: true,
      velaros: {
        pluginId: 'web-agent-bridge',
        audience: 'authorized',
        extensionManifest: 'extension/manifest.json',
        protocolVersion: 1,
        providers: ['chatgpt'],
        requiredAccountFeature: 'webAgentBridge',
      },
    },
    null,
    2
  )}\n`
)

console.log(`packaged VelarOS Web Agent Bridge resources v${plugin.version}`)
