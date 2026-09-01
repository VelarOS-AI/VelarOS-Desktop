#!/usr/bin/env node
// 用途：构建按需下载的 LanceDB 插件，仅携带当前平台原生库与运行依赖。
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { copyPackageClosure, resolvePackageManifestPath } from './resourcePackageHelpers.mjs'
import { ResourcePlugins } from './resourcePluginCatalog.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outputRoot = resolveGeneratedPath(repoRoot, 'electron', 'resources', 'lancedb')
const resolver = createRequire(join(repoRoot, 'package.json'))
const plugin = ResourcePlugins.find(({ id }) => id === 'lancedb')
if (!plugin?.version || !plugin.runtimePackageName) {
  throw new Error('LanceDB 插件目录缺少制品版本或运行库包名')
}
const packageName = plugin.runtimePackageName
const platformSuffix = {
  darwin: `${process.arch}`,
  win32: `${process.arch}-msvc`,
  linux: `${process.arch}-${process.env.VELAROS_LIBC === 'musl' ? 'musl' : 'gnu'}`,
}[process.platform]
if (!platformSuffix) throw new Error(`LanceDB 暂不支持 ${process.platform}-${process.arch}`)
const platformPackage = `${packageName}-${process.platform}-${platformSuffix}`
const manifest = JSON.parse(
  await readFile(await resolvePackageManifestPath(packageName, resolver), 'utf8')
)

await rm(outputRoot, { recursive: true, force: true })
await mkdir(outputRoot, { recursive: true })
await copyPackageClosure({
  outputRoot,
  packageNames: [packageName, platformPackage, 'apache-arrow'],
  resolver,
})
await writeFile(
  join(outputRoot, 'package.json'),
  `${JSON.stringify(
    {
      name: '@velaros/plugin-lancedb',
      version: plugin.version,
      private: true,
      type: 'commonjs',
      velaros: {
        runtimePackage: { name: packageName, version: manifest.version },
      },
    },
    null,
    2
  )}\n`,
  'utf8'
)

console.log(
  `packaged LanceDB plugin ${plugin.version} with ${packageName}@${manifest.version} for ${process.platform}-${process.arch}`
)
