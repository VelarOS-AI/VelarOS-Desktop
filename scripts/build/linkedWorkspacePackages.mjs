// 用途：发现 Desktop 明确链接到仓外的 @velaros-ai 包，并校验其公开构建产物是否完整。

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'

function isPathInside(path, root) {
  const relation = relative(resolve(root), resolve(path))
  return relation === '' || (!relation.startsWith(`..${sep}`) && relation !== '..')
}

function listLinkedVelarosPackageRoots(desktopRoot) {
  const manifest = JSON.parse(readFileSync(resolve(desktopRoot, 'package.json'), 'utf8'))
  const names = [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ]
    .filter((name) => name.startsWith('@velaros-ai/'))
    .sort()

  return [...new Set(names)].flatMap((name) => {
    const logicalRoot = resolve(desktopRoot, 'node_modules', name)
    if (!existsSync(logicalRoot)) return []

    const realRoot = realpathSync(logicalRoot)
    if (isPathInside(realRoot, resolve(desktopRoot, 'node_modules'))) return []
    return [{ name, logicalRoot, realRoot }]
  })
}

function collectExportTargets(value, targets = []) {
  if (typeof value === 'string') {
    if (value.startsWith('./dist/') && !value.includes('*')) targets.push(value)
    return targets
  }
  if (Array.isArray(value)) {
    for (const item of value) collectExportTargets(item, targets)
    return targets
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectExportTargets(item, targets)
  }
  return targets
}

function linkedPackageExportsReady(entry) {
  try {
    const manifest = JSON.parse(readFileSync(resolve(entry.realRoot, 'package.json'), 'utf8'))
    const targets = [...new Set(collectExportTargets(manifest.exports))]
    return targets.length > 0 && targets.every((target) => existsSync(resolve(entry.realRoot, target)))
  } catch {
    return false
  }
}

function linkedPackageDistFingerprint(entry) {
  if (!linkedPackageExportsReady(entry)) return null

  const distRoot = resolve(entry.realRoot, 'dist')
  const hash = createHash('sha256')
  const visit = (directory) => {
    for (const child of readdirSync(directory, { withFileTypes: true }).sort((left, right) =>
      left.name.localeCompare(right.name)
    )) {
      const path = resolve(directory, child.name)
      if (child.isDirectory()) {
        visit(path)
        continue
      }
      if (!child.isFile()) continue

      const metadata = statSync(path, { bigint: true })
      hash.update(relative(distRoot, path))
      hash.update('\0')
      hash.update(metadata.size.toString())
      hash.update('\0')
      hash.update(metadata.mtimeNs.toString())
      hash.update('\0')
    }
  }

  try {
    visit(distRoot)
    return hash.digest('hex')
  } catch {
    return null
  }
}

function isLinkedPackageDistPath(path, entries) {
  return entries.some(
    (entry) =>
      isPathInside(path, resolve(entry.logicalRoot, 'dist')) ||
      isPathInside(path, resolve(entry.realRoot, 'dist'))
  )
}

export {
  isLinkedPackageDistPath,
  isPathInside,
  linkedPackageDistFingerprint,
  linkedPackageExportsReady,
  listLinkedVelarosPackageRoots,
}
