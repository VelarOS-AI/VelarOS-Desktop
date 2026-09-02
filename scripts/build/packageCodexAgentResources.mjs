#!/usr/bin/env node
// 用途：构建按需下载的 Codex SDK 插件，仅携带当前平台 SDK 与可执行文件。
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { copyPackageClosure, resolvePackageManifestPath } from './resourcePackageHelpers.mjs'
import { ResourcePlugins } from './resourcePluginCatalog.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outputRoot = resolveGeneratedPath(repoRoot, 'electron', 'resources', 'codex-agent')
const resolver = createRequire(join(repoRoot, 'package.json'))
const plugin = ResourcePlugins.find(({ id }) => id === 'codex-agent')
if (!plugin?.runtimePackageName) throw new Error('Codex SDK 插件目录缺少运行库包名')

const sdkPackage = plugin.runtimePackageName
const cliPackage = '@openai/codex'
const platformPackage = `${cliPackage}-${process.platform}-${process.arch}`
const sdkManifest = JSON.parse(
  await readFile(await resolvePackageManifestPath(sdkPackage, resolver), 'utf8')
)

await rm(outputRoot, { recursive: true, force: true })
await mkdir(outputRoot, { recursive: true })
await copyPackageClosure({
  outputRoot,
  packageNames: [sdkPackage, cliPackage, platformPackage],
  resolver,
})
await writeFile(
  join(outputRoot, 'package.json'),
  `${JSON.stringify(
    {
      name: '@velaros/plugin-codex-agent',
      version: sdkManifest.version,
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
  `packaged Codex SDK plugin ${sdkManifest.version} for ${process.platform}-${process.arch}`
)
