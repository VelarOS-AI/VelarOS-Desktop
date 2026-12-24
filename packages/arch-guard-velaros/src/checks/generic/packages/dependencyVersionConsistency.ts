import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/engineering/guard/plugin'
import { isStringArray, readOption } from '../_helpers'

type PackageManifest = Record<string, unknown>

interface ManifestEntry {
  relativePath: string
  manifest: PackageManifest
}

/**
 * 通用规则：monorepo 内同一个外部依赖在多个 package.json 中必须使用一致的版本号。
 *
 * 这是 monorepo 里非常常见的隐患：root 用 typescript@5.6，子包用 typescript@5.7，
 * 导致开发体验和构建产物在不同包之间漂移。
 *
 * options:
 *   - `packagesDir`: 监管的子包目录，默认 `packages`。
 *   - `includeRoot`: 是否把根 package.json 也算进版本对账，默认 true。
 *   - `ignoreDependencies`: 跳过这些依赖（如 `workspace:*` 或某些桥接包）。
 *   - `ignoreScopes`: 跳过整个 scope，例如 `["@velaros/"]` 跳过所有内部包。
 *   - `dependencyTypes`: 检查哪些字段，默认 `["dependencies","devDependencies"]`。
 *     注意：`peerDependencies` 默认不参与对账——peer 是包对下游消费者的兼容契约，
 *     按设计就该是宽松 range；和包内部的 dep/devDep 强行对齐反而会逼库变成严苛 pin。
 */
const dependencyVersionConsistency = defineCheck({
  id: 'packages/dependency-version-consistency',
  title: 'Dependency Version Consistency',
  description: 'monorepo 内同一个外部依赖在多个 package.json 必须使用一致的版本号。',
  verifies: [
    '跨 root + packages/*/package.json 比对每个依赖的版本，发现不一致即报告。',
    '内部 workspace 引用（workspace:* / link:* / file:*）会被自动忽略。',
    '允许通过 ignoreDependencies / ignoreScopes 显式豁免。',
  ],
  tags: ['packages', 'monorepo'],
  defaultSeverity: 'warning',
  run({ context, report }) {
    const packagesDir =
      typeof context.options.packagesDir === 'string' ? context.options.packagesDir : 'packages'
    const includeRoot = context.options.includeRoot !== false
    const ignoreDependencies = new Set(
      readOption(context, 'ignoreDependencies', [] as readonly string[], isStringArray)
    )
    const ignoreScopes = readOption(context, 'ignoreScopes', [] as readonly string[], isStringArray)
    const dependencyTypes = readOption(
      context,
      'dependencyTypes',
      ['dependencies', 'devDependencies'] as readonly string[],
      isStringArray
    )

    const manifests: ManifestEntry[] = []

    if (includeRoot) {
      const rootPath = resolve(context.rootDir, 'package.json')
      if (existsSync(rootPath)) {
        try {
          manifests.push({
            relativePath: 'package.json',
            manifest: JSON.parse(readFileSync(rootPath, 'utf-8')) as PackageManifest,
          })
        } catch {
          context.log.warn(
            'packages/dependency-version-consistency: failed to parse root package.json'
          )
        }
      }
    }

    manifests.push(...readChildManifests(context.rootDir, packagesDir))

    const versionsByDependency = new Map<string, Map<string, string[]>>()

    for (const { relativePath, manifest } of manifests) {
      for (const depType of dependencyTypes) {
        const deps = manifest[depType] as Record<string, string> | undefined
        if (!deps) continue
        for (const [depName, version] of Object.entries(deps)) {
          if (ignoreDependencies.has(depName)) continue
          if (ignoreScopes.some((scope) => depName.startsWith(scope))) continue
          if (isInternalSpecifier(version)) continue

          if (!versionsByDependency.has(depName)) {
            versionsByDependency.set(depName, new Map())
          }
          const versionMap = versionsByDependency.get(depName)!
          if (!versionMap.has(version)) versionMap.set(version, [])
          versionMap.get(version)!.push(`${relativePath} (${depType})`)
        }
      }
    }

    const section = report.section('Inconsistent dependency versions')
    const sortedDeps = [...versionsByDependency.entries()].sort(([a], [b]) => a.localeCompare(b))
    for (const [depName, versionMap] of sortedDeps) {
      if (versionMap.size <= 1) continue
      const versions = [...versionMap.entries()]
        .map(([version, sources]) => `${version} in [${sources.sort().join(', ')}]`)
        .sort()
      section.add({
        ruleId: 'version-mismatch',
        message: `"${depName}" is declared with ${versionMap.size} different versions across the workspace: ${versions.join(' ; ')}.`,
        fingerprintInput: `${depName}::${[...versionMap.keys()].sort().join('|')}`,
        suggestion:
          'Pin one canonical version (often in root package.json) and update sibling packages to match.',
      })
    }
  },
})

/** packagesDir 下每个一级子目录的 package.json；读不出来的跳过。 */
function readChildManifests(rootDir: string, packagesDir: string): ManifestEntry[] {
  const absoluteDir = resolve(rootDir, packagesDir)
  if (!existsSync(absoluteDir)) return []

  const entries: ManifestEntry[] = []
  for (const entry of readdirSync(absoluteDir)) {
    const relativePath = `${packagesDir}/${entry}/package.json`
    const packageJsonPath = resolve(rootDir, relativePath)
    if (!existsSync(packageJsonPath)) continue
    try {
      entries.push({
        relativePath,
        manifest: JSON.parse(readFileSync(packageJsonPath, 'utf-8')) as PackageManifest,
      })
    } catch {
      continue
    }
  }
  return entries
}

function isInternalSpecifier(version: string): boolean {
  return (
    version.startsWith('workspace:') ||
    version.startsWith('link:') ||
    version.startsWith('file:') ||
    version.startsWith('portal:') ||
    version.startsWith('catalog:')
  )
}

export { dependencyVersionConsistency }
