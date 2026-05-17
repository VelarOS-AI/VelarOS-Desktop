import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'

import type { CheckRunContext } from '../../core/defineCheck'

interface PackageManifest {
  name?: string
  version?: string
  main?: string
  module?: string
  types?: string
  exports?: unknown
  files?: readonly string[]
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  [key: string]: unknown
}

interface DiscoveredPackage {
  packageJsonPath: string
  packageDir: string
  packageName: string
  manifest: PackageManifest
  readmePath?: string
  srcDir?: string
}

/** 在指定 packagesDir 下发现所有 package.json（一级子目录），返回结构化清单。 */
function discoverPackages(context: CheckRunContext, packagesDir: string): DiscoveredPackage[] {
  const absoluteDir = resolve(context.rootDir, packagesDir)
  if (!existsSync(absoluteDir)) return []

  const result: DiscoveredPackage[] = []
  for (const entry of readdirSync(absoluteDir)) {
    const packageDir = resolve(absoluteDir, entry)
    const packageJsonPath = resolve(packageDir, 'package.json')
    if (!existsSync(packageJsonPath)) continue

    let manifest: PackageManifest
    try {
      manifest = JSON.parse(readFileSync(packageJsonPath, 'utf-8')) as PackageManifest
    } catch {
      continue
    }
    const readmePath = resolve(packageDir, 'README.md')
    const srcDir = resolve(packageDir, 'src')
    const item: DiscoveredPackage = {
      packageJsonPath,
      packageDir,
      packageName: manifest.name ?? basename(packageDir),
      manifest,
    }
    if (existsSync(readmePath)) item.readmePath = readmePath
    if (existsSync(srcDir)) item.srcDir = srcDir
    result.push(item)
  }
  return result
}

/** 把 exports 字段中的 sub-path key 提取出来（如 ".", "./utils", "./checks/*"）。 */
function getPackageExportKeys(manifest: PackageManifest): string[] {
  const exportsValue = manifest.exports
  if (!exportsValue) {
    return manifest.main ? ['.'] : []
  }
  if (typeof exportsValue === 'string' || Array.isArray(exportsValue)) {
    return ['.']
  }
  if (typeof exportsValue !== 'object') return []
  const keys = Object.keys(exportsValue)
  if (keys.some((key) => key.startsWith('.'))) {
    return keys
  }
  return ['.']
}

/** 把 exports 中的 sub-path key 转换成 public import specifier，如 "@scope/pkg/utils"。 */
function exportKeyToPublicImport(packageName: string, exportKey: string): Nullable<string> {
  if (exportKey === '.') return packageName
  if (exportKey.startsWith('./')) return `${packageName}/${exportKey.slice(2)}`
  return null
}

/** 该 manifest 暴露的全部 public import specifier。 */
function listPublicImports(manifest: PackageManifest): string[] {
  if (!manifest.name) return []
  return getPackageExportKeys(manifest)
    .map((key) => exportKeyToPublicImport(manifest.name!, key))
    .filter((value): value is string => value !== null)
    .sort()
}

/** 收集 dependencies / devDependencies / peer / optional 中所有依赖名（含 @scope/）。 */
function collectAllDependencyNames(manifest: PackageManifest): Set<string> {
  const sections: ReadonlyArray<keyof PackageManifest> = [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]
  const result = new Set<string>()
  for (const section of sections) {
    const value = manifest[section] as Record<string, string> | undefined
    if (!value) continue
    for (const name of Object.keys(value)) {
      result.add(name)
    }
  }
  return result
}

/** 判定 exports value 是否引用了源码目录（如 ./src/xxx），用于禁止发布前未编译。 */
function exportsReferenceSourceFiles(exportsValue: unknown): boolean {
  if (typeof exportsValue === 'string') {
    return exportsValue.startsWith('./src') || exportsValue.includes('/src/')
  }
  if (Array.isArray(exportsValue)) {
    return exportsValue.some((item) => exportsReferenceSourceFiles(item))
  }
  if (exportsValue && typeof exportsValue === 'object') {
    return Object.values(exportsValue as Record<string, unknown>).some((value) =>
      exportsReferenceSourceFiles(value)
    )
  }
  return false
}

/** 给定一个 package 内的文件，返回其所属 packageName（基于 packageRoots 表）。 */
function findOwningPackageName(
  filePath: string,
  packages: readonly DiscoveredPackage[]
): Nullable<string> {
  const normalized = filePath.split('\\').join('/')
  for (const pkg of packages) {
    const root = pkg.packageDir.split('\\').join('/')
    if (normalized === root || normalized.startsWith(`${root}/`)) {
      return pkg.packageName
    }
  }
  return null
}

/** 从 specifier 中提取 @scope/pkg；非 scope 的取首段。 */
function getPackageNameOfSpecifier(specifier: string): Nullable<string> {
  const scoped = specifier.match(/^(@[^/]+\/[^/]+)(?:\/|$)/)
  if (scoped?.[1]) return scoped[1]
  const bare = specifier.match(/^([^./@][^/]*)(?:\/|$)/)
  if (bare?.[1]) return bare[1]
  return null
}

/** 该 specifier 是否被 manifest.exports（或 main）所暴露。 */
function manifestSupportsSpecifier(manifest: PackageManifest, specifier: string): boolean {
  if (!manifest.name) return false
  if (specifier === manifest.name) {
    return getPackageExportKeys(manifest).includes('.') || Boolean(manifest.main)
  }
  if (!manifest.name) return false
  if (getPackageNameOfSpecifier(specifier) !== manifest.name) return false

  const exportsValue = manifest.exports
  if (!exportsValue || typeof exportsValue !== 'object' || Array.isArray(exportsValue)) {
    return false
  }
  const subPath = `.${specifier.slice(manifest.name.length)}`
  return getPackageExportKeys(manifest).some((exportKey) => matchesExportKey(exportKey, subPath))
}

function matchesExportKey(exportKey: string, subPath: string): boolean {
  if (exportKey === subPath) return true
  if (!exportKey.includes('*')) return false
  const [prefix = '', suffix = ''] = exportKey.split('*')
  return subPath.startsWith(prefix) && subPath.endsWith(suffix)
}

export {
  collectAllDependencyNames,
  discoverPackages,
  exportKeyToPublicImport,
  exportsReferenceSourceFiles,
  findOwningPackageName,
  getPackageExportKeys,
  getPackageNameOfSpecifier,
  listPublicImports,
  manifestSupportsSpecifier,
}
export type { DiscoveredPackage, PackageManifest }
