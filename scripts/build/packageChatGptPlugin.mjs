#!/usr/bin/env node
// 用途：从显式源码或正式制品输入打包按需下载的 ChatGPT 网页桥插件。
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { ChatGptPluginInput } from './chatGptPluginInput.mjs'
import { ChatGptPlugin, ChatGptPluginPackager } from './chatGptPluginPackager.mjs'
import { resolveChatGptPluginReleaseArtifact } from './chatGptPluginReleaseArtifact.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const packageRoot = resolveGeneratedPath(repoRoot, 'electron', 'resources', 'chatgpt')
const configuredInput = new ChatGptPluginInput({ repositoryRoot: repoRoot })
const resourceInput =
  configuredInput.configuredResourceInput() ??
  (await resolveChatGptPluginReleaseArtifact({ repositoryRoot: repoRoot }))

await rm(packageRoot, { recursive: true, force: true })
await mkdir(packageRoot, { recursive: true })
await new ChatGptPluginPackager({ packageRoot, resourceInput }).package()
await writeFile(
  join(packageRoot, 'package.json'),
  `${JSON.stringify(
    {
      name: '@velaros/plugin-chatgpt',
      version: ChatGptPlugin.version,
      private: true,
    },
    null,
    2
  )}\n`,
  'utf8'
)

console.log(`packaged ChatGPT bridge plugin v${ChatGptPlugin.version} from ${resourceInput.kind}`)
