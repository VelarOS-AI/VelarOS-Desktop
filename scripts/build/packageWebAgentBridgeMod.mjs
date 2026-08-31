#!/usr/bin/env node
// 用途：从显式源码或正式制品输入打包按需下载的 ChatGPT 网页桥插件。
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { WebAgentBridgeInput } from './webAgentBridgeInput.mjs'
import { WebAgentBridgeMod, WebAgentBridgeModPackager } from './webAgentBridgeModPackager.mjs'
import { resolveWebAgentBridgeReleaseArtifact } from './webAgentBridgeReleaseArtifact.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const packageRoot = resolveGeneratedPath(repoRoot, 'electron', 'resources', 'chatgpt')
const configuredInput = new WebAgentBridgeInput({ repositoryRoot: repoRoot })
const resourceInput =
  configuredInput.configuredResourceInput() ??
  (await resolveWebAgentBridgeReleaseArtifact({ repositoryRoot: repoRoot }))

await rm(packageRoot, { recursive: true, force: true })
await mkdir(packageRoot, { recursive: true })
await new WebAgentBridgeModPackager({ packageRoot, resourceInput }).package()
await writeFile(
  join(packageRoot, 'package.json'),
  `${JSON.stringify(
    {
      name: '@velaros/plugin-chatgpt',
      version: WebAgentBridgeMod.version,
      private: true,
    },
    null,
    2
  )}\n`,
  'utf8'
)

console.log(
  `packaged ChatGPT bridge plugin v${WebAgentBridgeMod.version} from ${resourceInput.kind}`
)
