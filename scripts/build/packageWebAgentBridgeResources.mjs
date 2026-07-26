#!/usr/bin/env node
// 用途：从显式源码或正式制品输入打包网页 Agent Chrome 扩展资源插件。
import { mkdir, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ResourcePlugins } from './resourcePluginCatalog.mjs'
import { WebAgentBridgeInput } from './webAgentBridgeInput.mjs'
import { WebAgentBridgeResourcePackager } from './webAgentBridgeResourcePackager.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const plugin = ResourcePlugins.find(({ id }) => id === 'web-agent-bridge')
if (!plugin?.version) throw new Error('web-agent-bridge 版本未配置')

const packageRoot = join(
  repoRoot,
  'out',
  'resources',
  plugin.dir,
  '@velaros-internal',
  'web-agent-bridge-runtime'
)
const resourceInput = new WebAgentBridgeInput({
  repositoryRoot: repoRoot,
}).requireResourceInput()

await rm(join(repoRoot, 'out', 'resources', plugin.dir), { recursive: true, force: true })
await mkdir(packageRoot, { recursive: true })
await new WebAgentBridgeResourcePackager({
  packageRoot,
  plugin,
  resourceInput,
}).package()

console.log(
  `packaged VelarOS Web Agent Bridge resources v${plugin.version} from ${resourceInput.kind}`
)
