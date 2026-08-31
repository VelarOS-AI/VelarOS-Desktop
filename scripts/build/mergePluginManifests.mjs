// 用途：校验并合并各原生平台独立生成的资源插件产物与 manifest。
import { createHash } from 'node:crypto'
import { access, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { GeneratedDirectories } from '../generatedPaths.mjs'

async function findManifestPaths(root) {
  const manifests = []

  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        await walk(path)
      } else if (entry.name === 'manifest.json') {
        manifests.push(path)
      }
    }
  }

  await walk(root)
  return manifests.sort()
}

async function sha256Of(path) {
  const content = await readFile(path)
  return createHash('sha256').update(content).digest('hex')
}

async function mergePluginManifests(inputRoot, outputRoot) {
  const manifestPaths = await findManifestPaths(inputRoot)
  if (manifestPaths.length === 0) throw new Error(`没有在 ${inputRoot} 中找到插件 manifest.json`)

  await rm(outputRoot, { recursive: true, force: true })
  await mkdir(outputRoot, { recursive: true })
  const merged = { plugins: {}, generatedAt: Date.now() }

  for (const manifestPath of manifestPaths) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    if (!manifest.plugins || typeof manifest.plugins !== 'object') {
      throw new Error(`插件 manifest 结构无效：${manifestPath}`)
    }

    for (const [pluginId, entry] of Object.entries(manifest.plugins)) {
      if (!entry || typeof entry !== 'object' || typeof entry.version !== 'string') {
        throw new Error(`插件 ${pluginId} 缺少有效版本：${manifestPath}`)
      }

      const mergedEntry = merged.plugins[pluginId] ?? { version: entry.version, platforms: {} }
      if (mergedEntry.version !== entry.version) {
        throw new Error(`插件 ${pluginId} 的平台产物版本不一致：${mergedEntry.version} / ${entry.version}`)
      }

      for (const [platformKey, artifact] of Object.entries(entry.platforms ?? {})) {
        if (!artifact || typeof artifact.file !== 'string' || basename(artifact.file) !== artifact.file) {
          throw new Error(`插件 ${pluginId}/${platformKey} 的产物文件名无效`)
        }

        const sourcePath = join(dirname(manifestPath), artifact.file)
        await access(sourcePath)
        const actualSha256 = await sha256Of(sourcePath)
        if (actualSha256 !== artifact.sha256) {
          throw new Error(`插件 ${pluginId}/${platformKey} 的 sha256 与 manifest 不一致`)
        }

        const existing = mergedEntry.platforms[platformKey]
        if (existing && existing.sha256 !== artifact.sha256) {
          throw new Error(`插件 ${pluginId}/${platformKey} 出现冲突的重复产物`)
        }

        await cp(sourcePath, join(outputRoot, artifact.file))
        mergedEntry.platforms[platformKey] = artifact
      }

      merged.plugins[pluginId] = mergedEntry
    }
  }

  const outputManifestPath = join(outputRoot, 'manifest.json')
  await writeFile(outputManifestPath, `${JSON.stringify(merged, null, 2)}\n`)
  return { manifestPath: outputManifestPath, sourceCount: manifestPaths.length, manifest: merged }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const inputRoot = resolve(process.argv[2] ?? 'artifacts/plugin-platforms')
  const outputRoot = resolve(process.argv[3] ?? GeneratedDirectories.plugins)
  try {
    const result = await mergePluginManifests(inputRoot, outputRoot)
    console.log(`✓ 已合并 ${result.sourceCount} 份平台 manifest：${result.manifestPath}`)
  } catch (error) {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}

export { mergePluginManifests }
