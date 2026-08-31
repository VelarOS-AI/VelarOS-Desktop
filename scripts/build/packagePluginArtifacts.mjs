#!/usr/bin/env node
// 用途：把已构建的资源插件 runtime 打包成插件市场分发产物。
// 把 build/electron/resources 下已就绪的资源插件运行时打成可分发产物：
//   artifacts/plugins/<tool>-<platform>-<arch>-<version>.tar.gz + manifest.json（sha256/size/version）
//
// 产物供应用内插件市场运行时下载：
//   - 生产：独立上传到公开 GitHub Release；Cloud 匿名读取资产，Desktop 通过 Cloud 获取当前目录
//   - 本地验证：为 Cloud 的 VELAROS_PLUGIN_ARTIFACT_BASE 配置测试产物源，再由 Desktop 登录下载。
//     注意该环境变量**只属于 Cloud**：Desktop 侧不读任何 env，产物 base 是装配期注入的函数
//     `artifactBase: () => cloudAccountService.getPluginArtifactBaseUrl()`。
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import * as tar from 'tar'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { getResourcePluginCatalog } from './resourcePluginCatalog.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const resourcesRoot = resolveGeneratedPath(repoRoot, 'electron', 'resources')
const outputRoot = resolveGeneratedPath(repoRoot, 'plugins')
const platformKey = `${process.platform}-${process.arch}`
const requestedPluginIds = new Set(
  process.argv
    .slice(2)
    .map((id) => id.trim())
    .filter(Boolean)
)

// 插件 id → build/electron/resources 下的一级目录（目录内为平台包，可能带 npm scope 层级）。
// 多数插件 id === 目录名；computeruse 的目录名是 computer-use，单独映射。
const Plugins = await getResourcePluginCatalog()
const knownPluginIds = new Set(Plugins.map(({ id }) => id))
for (const id of requestedPluginIds) {
  if (!knownPluginIds.has(id)) throw new Error(`unknown resource plugin: ${id}`)
}

async function exists(path) {
  return stat(path).then(
    () => true,
    () => false
  )
}

/** 找到 <resourcesRoot>/<tool> 下平台包的 package.json（兼容 @scope/pkg 两层结构）。 */
async function findPackageManifest(toolRoot) {
  const stack = ['']
  while (stack.length > 0) {
    const relative = stack.pop()
    const current = join(toolRoot, relative)
    const manifestPath = join(current, 'package.json')
    if (await exists(manifestPath)) return manifestPath

    const entries = await readdir(current, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.isDirectory() && relative.split('/').filter(Boolean).length < 2) {
        stack.push(relative ? `${relative}/${entry.name}` : entry.name)
      }
    }
  }
  return null
}

async function sha256Of(filePath) {
  const hash = createHash('sha256')
  await new Promise((resolveHash, rejectHash) => {
    createReadStream(filePath)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', resolveHash)
      .on('error', rejectHash)
  })
  return hash.digest('hex')
}

async function packagePlugin(id, dir, expectedVersion) {
  const toolRoot = join(resourcesRoot, dir)
  if (!(await exists(toolRoot))) {
    console.warn(`skip ${id}: ${toolRoot} not found (run the package*Resources script first)`)
    return null
  }

  const manifestPath = await findPackageManifest(toolRoot)
  if (!manifestPath) {
    console.warn(`skip ${id}: no platform package.json under ${toolRoot}`)
    return null
  }

  const version = JSON.parse(await readFile(manifestPath, 'utf8')).version ?? '0.0.0'
  if (version !== expectedVersion) {
    throw new Error(`${id} 构建版本 ${version} 与发布版本 ${expectedVersion} 不一致`)
  }
  const artifactFile = `${id}-${platformKey}-${version}.tar.gz`
  const artifactPath = join(outputRoot, artifactFile)

  // 归档内容 = <tool> 目录内的相对结构，安装端解压后整体 rename 成 <installRoot>/<tool>。
  // "./" 前缀避免 @scope 目录被 node-tar 当成 @archive 语法。
  const entries = (await readdir(toolRoot)).sort().map((entry) => `./${entry}`)
  await rm(artifactPath, { force: true })
  await tar.c(
    {
      gzip: true,
      cwd: toolRoot,
      file: artifactPath,
      portable: true,
      mtime: new Date(0),
    },
    entries
  )

  const [sha256, { size }] = await Promise.all([sha256Of(artifactPath), stat(artifactPath)])
  console.log(`packaged ${artifactFile} (${(size / 1024 / 1024).toFixed(1)} MB)`)
  return { id, version, file: artifactFile, sha256, size }
}

await mkdir(outputRoot, { recursive: true })

const manifestPath = join(outputRoot, 'manifest.json')
const existing = (await exists(manifestPath))
  ? JSON.parse(await readFile(manifestPath, 'utf8'))
  : { plugins: {} }

for (const { id, dir, version } of Plugins) {
  if (requestedPluginIds.size > 0 && !requestedPluginIds.has(id)) continue
  const artifact = await packagePlugin(id, dir, version)
  if (!artifact) continue

  const entry = existing.plugins[id] ?? { version: artifact.version, platforms: {} }
  entry.version = artifact.version
  entry.platforms[platformKey] = {
    file: artifact.file,
    sha256: artifact.sha256,
    size: artifact.size,
  }
  existing.plugins[id] = entry
}

existing.generatedAt = Date.now()
await writeFile(manifestPath, `${JSON.stringify(existing, null, 2)}\n`)
console.log(`manifest written: ${manifestPath}`)
