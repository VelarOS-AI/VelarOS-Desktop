#!/usr/bin/env node
// 用途：保证 renderer 只消费 Agent 的 browser-safe 公共面，并用真实 browser bundle 阻止 Node 运行时泄漏。
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { extname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'

const BrowserAgentRuntimeSpecifiers = new Set([
  '@velaros-ai/agent/chat',
  '@velaros-ai/agent/chat-stream',
])
const RendererFacingSourceDirectories = Object.freeze([
  'apps/desktop/src/renderer',
  'apps/desktop/src/shared',
  'packages/ipc/src',
])
const SourceExtensions = new Set(['.js', '.jsx', '.mjs', '.mts', '.ts', '.tsx'])
const IgnoredDirectories = new Set(['dist', 'node_modules', 'out'])
const AgentRuntimeSpecifierPattern =
  /\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)['"](@velaros-ai\/agent(?:\/[^'"]+)?)['"]/gu

function isBrowserAgentSpecifier(specifier) {
  return (
    BrowserAgentRuntimeSpecifiers.has(specifier) ||
    specifier === '@velaros-ai/agent/protocol' ||
    specifier.startsWith('@velaros-ai/agent/protocol/')
  )
}

export class RendererAgentBoundaryCheck {
  constructor({ repositoryRoot, sourceDirectories = RendererFacingSourceDirectories }) {
    this.repositoryRoot = repositoryRoot
    this.sourceDirectories = sourceDirectories
  }

  async run() {
    const violations = this.findUnsafeRendererImports()
    if (violations.length > 0) {
      throw new Error(
        `Renderer Agent boundary failed:\n${violations.map((item) => `- ${item}`).join('\n')}`
      )
    }

    const bundle = await this.bundleBrowserEntries()
    return {
      bundledInputs: Object.keys(bundle.metafile?.inputs ?? {}).length,
      scannedFiles: this.collectSourceFiles().length,
    }
  }

  findUnsafeRendererImports() {
    return this.collectSourceFiles().flatMap((filePath) => {
      const source = readFileSync(filePath, 'utf8')
      return [...source.matchAll(AgentRuntimeSpecifierPattern)].flatMap((match) => {
        const specifier = match[1]
        if (isBrowserAgentSpecifier(specifier)) return []
        const line = source.slice(0, match.index).split(/\r?\n/u).length
        return [
          `${this.normalizePath(filePath)}:${line} imports ${specifier}; renderer-facing code must use @velaros-ai/agent/chat, @velaros-ai/agent/chat-stream, or @velaros-ai/agent/protocol subpaths.`,
        ]
      })
    })
  }

  async bundleBrowserEntries() {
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
            "import * as AgentChat from '@velaros-ai/agent/chat';\n" +
            "import * as AgentChatStream from '@velaros-ai/agent/chat-stream';\n" +
            "import * as AgentProtocol from '@velaros-ai/agent/protocol';\n" +
            'console.log(Object.keys(AgentChat), Object.keys(AgentChatStream), Object.keys(AgentProtocol));\n',
          loader: 'js',
          resolveDir: this.repositoryRoot,
          sourcefile: 'renderer-agent-boundary-entry.mjs',
        },
        treeShaking: false,
        write: false,
      })
    } catch (error) {
      throw new Error(
        `Renderer Agent browser bundle pulled a Node-only dependency:\n${this.formatBuildError(error)}`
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
    `OK: ${result.scannedFiles} renderer-facing files use browser-safe Agent entries; ${result.bundledInputs} bundle inputs contain no Node builtins.`
  )
}
