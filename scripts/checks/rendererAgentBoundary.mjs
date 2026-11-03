#!/usr/bin/env node
// 用途：保证渲染侧代码不导入 Agent 运行时，产品聊天协议只走 @velaros/ipc/protocol，并用真实 browser bundle 阻止 Node 运行时泄漏。
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { extname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'

const RendererFacingSourceDirectories = Object.freeze([
  'src/renderer',
  'src/shared',
  'packages/ipc/src',
])
/** 渲染层实际打包的是源码：构建与类型检查都把 @velaros/ipc 别名到 packages/ipc/src。 */
const ChatProtocolEntry = 'packages/ipc/src/protocol/index.ts'
const SourceExtensions = new Set(['.js', '.jsx', '.mjs', '.mts', '.ts', '.tsx'])
const IgnoredDirectories = new Set(['artifacts', 'build', 'dist', 'node_modules'])
const AgentRuntimeSpecifierPattern =
  /\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)['"](@velaros-ai\/(?:velaros\/)?agent(?:\/[^'"]+)?)['"]/gu

export class RendererAgentBoundaryCheck {
  constructor({
    repositoryRoot,
    sourceDirectories = RendererFacingSourceDirectories,
    protocolEntry = ChatProtocolEntry,
  }) {
    this.repositoryRoot = repositoryRoot
    this.sourceDirectories = sourceDirectories
    this.protocolEntry = protocolEntry
  }

  async run() {
    const violations = this.findAgentImports()
    if (violations.length > 0) {
      throw new Error(
        `Renderer Agent boundary failed:\n${violations.map((item) => `- ${item}`).join('\n')}`
      )
    }

    const bundle = await this.bundleChatProtocol()
    return {
      bundledInputs: Object.keys(bundle.metafile?.inputs ?? {}).length,
      scannedFiles: this.collectSourceFiles().length,
    }
  }

  findAgentImports() {
    return this.collectSourceFiles().flatMap((filePath) => {
      const source = readFileSync(filePath, 'utf8')
      return [...source.matchAll(AgentRuntimeSpecifierPattern)].map((match) => {
        const line = source.slice(0, match.index).split(/\r?\n/u).length
        return `${this.normalizePath(filePath)}:${line} imports ${match[1]}; renderer-facing code must not import the Agent runtime, the product chat protocol lives in @velaros/ipc/protocol.`
      })
    })
  }

  async bundleChatProtocol() {
    try {
      return await build({
        absWorkingDir: this.repositoryRoot,
        bundle: true,
        entryPoints: [resolve(this.repositoryRoot, this.protocolEntry)],
        format: 'esm',
        logLevel: 'silent',
        metafile: true,
        platform: 'browser',
        treeShaking: false,
        write: false,
      })
    } catch (error) {
      throw new Error(
        `Chat protocol browser bundle pulled a Node-only dependency:\n${this.formatBuildError(error)}`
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
  const result = await new RendererAgentBoundaryCheck({ repositoryRoot }).run()
  console.log(
    `OK: ${result.scannedFiles} renderer-facing files import no Agent runtime; the chat protocol bundles ${result.bundledInputs} inputs without Node builtins.`
  )
}
