#!/usr/bin/env node
// 用途：阻止 Desktop 运行、开发和默认检查路径重新依赖相邻仓库源码。
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { extname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const RuntimeSourceExtensions = new Set([
  '.cjs',
  '.css',
  '.cts',
  '.js',
  '.json',
  '.jsx',
  '.mjs',
  '.mts',
  '.ts',
  '.tsx',
  '.yaml',
  '.yml',
])
const IgnoredDirectories = new Set([
  '.git',
  '.turbo',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'release',
])
const HardSiblingReferencePatterns = Object.freeze([
  /(?:\.\.[\\/])+VelarOS-[A-Za-z0-9-]+(?:[\\/]|(?=$|[\s'"`)},;]))/gmu,
  /(?:join|resolve)\s*\([^)]*?['"]\.\.['"]\s*,\s*['"]VelarOS-[A-Za-z0-9-]+['"]/gmsu,
])

export const RequiredUiStyleImports = Object.freeze([
  '@velaros-ai/ui/styles/tokens/design-tokens.css',
  '@velaros-ai/ui/styles/components/index.css',
  '@velaros-ai/ui/styles/components/product.css',
])

export class NoSiblingSourceDependencyCheck {
  constructor({
    repositoryRoot,
    sourceDirectories = ['apps', 'packages', 'scripts'],
    tailwindEntry = 'apps/desktop/src/renderer/src/styles/entry/tailwind.css',
    uiPackageManifest = 'node_modules/@velaros-ai/ui/package.json',
  }) {
    this.repositoryRoot = repositoryRoot
    this.sourceDirectories = sourceDirectories
    this.tailwindEntry = resolve(repositoryRoot, tailwindEntry)
    this.uiPackageManifest = resolve(repositoryRoot, uiPackageManifest)
  }

  run() {
    const violations = [...this.findHardSiblingReferences(), ...this.validateUiStyleContract()]
    if (violations.length > 0) {
      throw new Error(
        `Desktop sibling-source boundary failed:\n${violations.map((item) => `- ${item}`).join('\n')}`
      )
    }
    return {
      scannedFiles: this.collectRuntimeSourceFiles().length,
      styleImports: [...RequiredUiStyleImports],
    }
  }

  collectRuntimeSourceFiles() {
    return this.sourceDirectories
      .flatMap((directory) => this.collectFiles(resolve(this.repositoryRoot, directory)))
      .sort()
  }

  collectFiles(directory) {
    if (!existsSync(directory)) return []

    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      if (IgnoredDirectories.has(entry.name)) return []
      const entryPath = resolve(directory, entry.name)
      if (entry.isDirectory()) return this.collectFiles(entryPath)
      if (!entry.isFile() || !RuntimeSourceExtensions.has(extname(entry.name))) {
        return []
      }
      return [entryPath]
    })
  }

  findHardSiblingReferences() {
    return this.collectRuntimeSourceFiles().flatMap((filePath) => {
      const source = readFileSync(filePath, 'utf8')
      return HardSiblingReferencePatterns.flatMap((pattern) =>
        [...source.matchAll(pattern)].map((match) => {
          const line = source.slice(0, match.index).split(/\r?\n/u).length
          return `${this.normalizePath(filePath)}:${line} hard-codes sibling source path ${match[0]}`
        })
      )
    })
  }

  validateUiStyleContract() {
    const violations = []
    if (!existsSync(this.tailwindEntry)) {
      return [`${this.normalizePath(this.tailwindEntry)} is missing.`]
    }
    if (!existsSync(this.uiPackageManifest)) {
      return [
        `${this.normalizePath(this.uiPackageManifest)} is unavailable; run bun install with GitHub Packages access.`,
      ]
    }

    const tailwindSource = readFileSync(this.tailwindEntry, 'utf8')
    const importedStyles = new Set(
      [...tailwindSource.matchAll(/@import\s+['"]([^'"]+)['"]/gu)].map((match) => match[1])
    )
    const uiManifest = JSON.parse(readFileSync(this.uiPackageManifest, 'utf8'))

    for (const styleImport of RequiredUiStyleImports) {
      if (!importedStyles.has(styleImport)) {
        violations.push(`${this.normalizePath(this.tailwindEntry)} must import ${styleImport}.`)
      }
      const exportPath = `./${styleImport.slice('@velaros-ai/ui/'.length)}`
      const exportTarget = uiManifest.exports?.[exportPath]
      if (
        typeof exportTarget !== 'string' ||
        !exportTarget.startsWith('./dist/') ||
        !exportTarget.endsWith('.css')
      ) {
        violations.push(`@velaros-ai/ui does not publish the required ${exportPath} CSS export.`)
      }
    }
    return violations
  }

  normalizePath(filePath) {
    return relative(this.repositoryRoot, filePath).split(sep).join('/')
  }
}

const currentFile = fileURLToPath(import.meta.url)
if (process.argv[1] && resolve(process.argv[1]) === currentFile) {
  const repositoryRoot = resolve(currentFile, '../../..')
  const result = new NoSiblingSourceDependencyCheck({ repositoryRoot }).run()
  console.log(
    `OK: ${result.scannedFiles} runtime files use published package boundaries; ${result.styleImports.length} UI style exports verified.`
  )
}
