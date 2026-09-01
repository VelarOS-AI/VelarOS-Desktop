#!/usr/bin/env node
// 用途：构建按需下载的 Claude Agent SDK 插件，仅携带当前平台可执行文件。
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { copyPackageClosure, resolvePackageManifestPath } from './resourcePackageHelpers.mjs'
import { ResourcePlugins } from './resourcePluginCatalog.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outputRoot = resolveGeneratedPath(repoRoot, 'electron', 'resources', 'claude-agent')
const resolver = createRequire(join(repoRoot, 'package.json'))
const plugin = ResourcePlugins.find(({ id }) => id === 'claude-agent')
if (!plugin?.version || !plugin.runtimePackageName) {
  throw new Error('Claude Agent 插件目录缺少制品版本或运行库包名')
}
const sdkPackage = plugin.runtimePackageName
const platformPackage = `${sdkPackage}-${process.platform}-${process.arch}`
const sdkManifest = JSON.parse(
  await readFile(await resolvePackageManifestPath(sdkPackage, resolver), 'utf8')
)

await rm(outputRoot, { recursive: true, force: true })
await mkdir(outputRoot, { recursive: true })
await copyPackageClosure({
  outputRoot,
  packageNames: [
    sdkPackage,
    platformPackage,
    '@anthropic-ai/sdk',
    '@modelcontextprotocol/sdk',
    'zod',
  ],
  resolver,
})
await writeFile(
  join(outputRoot, 'package.json'),
  `${JSON.stringify(
    {
      name: '@velaros/plugin-claude-agent',
      version: plugin.version,
      private: true,
      type: 'module',
      velaros: {
        runtimePackage: { name: sdkPackage, version: sdkManifest.version },
      },
    },
    null,
    2
  )}\n`,
  'utf8'
)

console.log(
  `packaged Claude Agent plugin ${plugin.version} with ${sdkPackage}@${sdkManifest.version} for ${process.platform}-${process.arch}`
)
