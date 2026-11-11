// 用途：开发窗口固定使用启动时的完整依赖，懒加载页面不读取其他仓库正在重建的 dist。
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import {
  linkedPackageDistFingerprint,
  listLinkedVelarosPackageRoots,
  packageOutputDirectories,
} from '../build/linkedWorkspacePackages.mjs'

function runtimeExport(target) {
  if (typeof target === 'string') return target
  if (Array.isArray(target)) return target.map(runtimeExport).find(Boolean)
  if (!target || typeof target !== 'object') return undefined
  for (const condition of ['browser', 'import', 'default']) {
    const value = runtimeExport(target[condition])
    if (value) return value
  }
  return undefined
}

function escapePattern(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

export async function createRendererPackageSnapshot(root) {
  const entries = listLinkedVelarosPackageRoots(root)
  const cache = resolve(root, 'node_modules/.cache/velaros-dev')
  await mkdir(cache, { recursive: true })
  const directory = await mkdtemp(join(cache, 'renderer-snapshot-'))
  const dispose = () => rm(directory, { recursive: true, force: true })
  try {
    const fingerprints = await Promise.all(entries.map(linkedPackageDistFingerprint))
    if (fingerprints.some((value) => !value))
      throw new Error('链接包正在构建，请等构建完成再启动开发窗口。')
    const aliases = []
    for (const entry of entries) {
      const packageRoot = join(directory, 'node_modules', entry.name)
      await mkdir(packageRoot, { recursive: true })
      await cp(join(entry.realRoot, 'package.json'), join(packageRoot, 'package.json'))
      for (const output of packageOutputDirectories(entry))
        await cp(join(entry.realRoot, output), join(packageRoot, output), { recursive: true })
      const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'))
      for (const [subpath, target] of Object.entries(manifest.exports ?? {})) {
        const exported = runtimeExport(target)
        if (!exported?.startsWith('./')) continue
        const specifier = subpath === '.' ? entry.name : `${entry.name}/${subpath.slice(2)}`
        aliases.push({
          find: new RegExp(`^${specifier.split('*').map(escapePattern).join('(.*)')}$`, 'u'),
          replacement: resolve(packageRoot, exported).replace('*', '$1'),
        })
      }
    }
    const copiedFingerprints = await Promise.all(entries.map(linkedPackageDistFingerprint))
    if (copiedFingerprints.some((fingerprint, index) => fingerprint !== fingerprints[index]))
      throw new Error('链接包在复制期间发生变化，请等构建完成再启动开发窗口。')
    return { aliases, dispose, directory }
  } catch (error) {
    await dispose()
    throw error
  }
}
