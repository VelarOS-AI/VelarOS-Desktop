#!/usr/bin/env node
// 用途：保证 renderer 只消费 Model 的显式浏览器入口，并用真实 browser bundle 阻止 Node 内建模块泄漏。
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { extname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'

const BrowserModelRuntimeSpecifiers = new Set([
  '@velaros-ai/model-runtime/catalog',
  '@velaros-ai/model-runtime/contracts',
])
const RendererFacingSourceDirectories = Object.freeze([
  'apps/desktop/src/renderer',
  'apps/desktop/src/shared',
  'packages/ipc/src',
])
const SourceExtensions = new Set(['.js', '.jsx', '.mjs', '.mts', '.ts', '.tsx'])
const IgnoredDirectories = new Set(['dist', 'node_modules', 'out'])
const ModelRuntimeSpecifierPattern =
  /\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)['"](@velaros-ai\/model-runtime(?:\/[^'"]+)?)['"]/gu

export class RendererModelBoundaryCheck {
  constructor({ repositoryRoot, sourceDirectories = RendererFacingSourceDirectories }) {
    this.repositoryRoot = repositoryRoot
    this.sourceDirectories = sourceDirectories
  }

  async run() {
    const violations = this.findUnsafeRendererImports()
    if (violations.length > 0) {
      throw new Error(
        `Renderer Model boundary failed:\n${violations.map((item) => `- ${item}`).join('\n')}`
      )
    }

    const bundle = await this.bundleBrowserEntry()
    return {
      bundledInputs: Object.keys(bundle.metafile?.inputs ?? {}).length,
      scannedFiles: this.collectSourceFiles().length,
    }
  }

  findUnsafeRendererImports() {
    return this.collectSourceFiles().flatMap((filePath) => {
      const source = readFileSync(filePath, 'utf8')
      return [...source.matchAll(ModelRuntimeSpecifierPattern)].flatMap((match) => {
        const specifier = match[1]
        if (BrowserModelRuntimeSpecifiers.has(specifier)) return []
        const line = source.slice(0, match.index).split(/\r?\n/u).length
        return [
          `${this.normalizePath(filePath)}:${line} imports ${specifier}; renderer-facing code must use @velaros-ai/model-runtime/contracts or @velaros-ai/model-runtime/catalog.`,
        ]
      })
    })
  }

  async bundleBrowserEntry() {
    try {
      return await build({
        absWorkingDir: this.repositoryRoot,
        bundle: true,
        format: 'esm',
        logLevel: 'silent',
        metafile: true,
        platform: 'browser',
        stdin: {
          contents:
            "import * as ModelCatalog from '@velaros-ai/model-runtime/catalog';\n" +
            "import * as ModelContracts from '@velaros-ai/model-runtime/contracts';\n" +
            'console.log(Object.keys(ModelCatalog), Object.keys(ModelContracts));\n',
          loader: 'js',
          resolveDir: this.repositoryRoot,
          sourcefile: 'renderer-model-boundary-entry.mjs',
        },
        treeShaking: false,
        write: false,
      })
    } catch (error) {
      throw new Error(
        `Renderer Model browser bundle pulled a Node-only dependency:\n${this.formatBuildError(error)}`
      )
    }
  }

  collectSourceFiles() {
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
      return entry.isFile() && SourceExtensions.has(extname(entry.name)) ? [entryPath] : []
    })
  }

  formatBuildError(error) {
    if (!(error instanceof Error)) return String(error)
    const errors = Array.isArray(error.errors) ? error.errors : []
    if (errors.length === 0) return error.message
    return errors
      .map((item) => item.text ?? String(item))
      .filter(Boolean)
      .join('\n')
  }

  normalizePath(filePath) {
    return relative(this.repositoryRoot, filePath).split(sep).join('/')
  }
}

const currentFile = fileURLToPath(import.meta.url)
if (process.argv[1] && resolve(process.argv[1]) === currentFile) {
  const repositoryRoot = resolve(currentFile, '../../..')
  const result = await new RendererModelBoundaryCheck({ repositoryRoot }).run()
  console.log(
    `OK: ${result.scannedFiles} renderer-facing files use explicit browser-safe Model entries; ${result.bundledInputs} bundle inputs contain no Node builtins.`
  )
}
