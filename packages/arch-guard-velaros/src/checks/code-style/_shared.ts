import { extname } from 'node:path'

import ts from 'typescript'

import type { CheckRunContext } from '@velaros/arch-guard'

/**
 * code-style 检查共享基础设施。
 *
 * 这里收纳所有 velaros code-style 子规则都会用到的：
 *  - 标准文件过滤集合（excluded fixtures/generated/test、portable library 豁免）
 *  - 文件作用域分类（runtime 文件、前端文件、container 文件等）
 *  - 共享 AST 缓存（通过 context.cache.memo 复用一次解析）
 *  - 工具函数：relative path、行号、字面量识别等
 *
 * 不直接对外发布；只被 velaros plugin 内部 check 复用。
 * 设计目标：每条 check 文件保持 50~120 行、可独立阅读、不重复编写过滤代码。
 */

/** monorepo 中"被视为运行时业务代码"的根，code-style 主要约束这部分。 */
const RuntimeSourceRoots: readonly string[] = [
  'src/main/',
  'src/preload/',
  'src/renderer/src/',
  'src/shared/',
  'packages/agent-runtime/src/',
  'packages/browser-runtime/src/',
  'packages/browser-tools/src/',
  'packages/core/src/',
  'packages/memory-knowledge/src/',
  'packages/model-runtime/src/',
  'packages/office-tools/src/',
  'packages/system-tools/src/',
  'packages/ui-foundation/src/',
  'packages/ui-velar/src/',
  'packages/workspace-tools/src/',
  'packages/workspace/src/',
]

/** 前端渲染层根。某些约束（如显式强转）只在 frontend 生效。 */
const FrontendSourceRoots: readonly string[] = [
  'src/renderer/src/',
  'packages/ui-foundation/src/',
  'packages/ui-velar/src/',
]

/** 凡是 arch-guard 自身或其它"可发布的便携包"，统一豁免 VelarOS 项目特有规则。 */
const PortableLibraryPrefixes: readonly string[] = [
  'packages/arch-guard/',
  'packages/arch-guard-velaros/',
  // @velaros/workspace 是面向外部消费者的 publishable package（npm 上的 workspace kernel），
  // 接口/字符串/注释按设计就是英文，不应被项目级中文规范倒打一耙。
  'packages/workspace/',
]

/**
 * 不应被任何 code-style 扫描覆盖的文件（自动生成/测试/夹具/类型声明/全局语义扩展实现）。
 *
 * extensions.ts 是进程级原型/全局 helper 装配入口，内部实现需要使用被业务代码禁止的底层写法。
 */
const SkippedFilePatterns: readonly RegExp[] = [
  /\.d\.ts$/,
  /\.generated\./,
  /^packages\/core\/src\/extensions\.ts$/,
  /^src\/shared\/extensions\.ts$/,
  /\/generated\//,
  /\/fixtures?\//,
  /\/mocks?\//,
  /\/test\//,
  /\/tests\//,
  /\/__tests__\//,
]

/** 中文注释豁免：上面通用集合 + 已显式产出的英文 i18n 字典等。 */
const ChineseTextExtraSkipPatterns: readonly RegExp[] = [
  /\/i18n\/messages\/en-US\.ts$/,
]

interface SourceFileInfo {
  absolutePath: string
  relativePath: string
  sourceFile: ts.SourceFile
}

interface CollectCodeStyleFilesOptions {
  /** 默认会跳过 test/generated 等。设 true 则不再跳过这些（用于中文注释扫描全部 .ts）。 */
  includeAuxiliary?: boolean
  /** 默认会跳过 portable library 包。设 false 则不豁免。 */
  excludePortableLibraries?: boolean
  /** 限定到 RuntimeSourceRoots 内（默认 true）。设 false 则全部扫描根。 */
  runtimeOnly?: boolean
  /** 限定到 FrontendSourceRoots（默认 false）。 */
  frontendOnly?: boolean
  /** 额外的跳过 pattern。 */
  extraSkipPatterns?: readonly RegExp[]
}

/**
 * 收集 code-style 检查关心的 TS/TSX 文件清单。
 *
 * 走 context.files.collect（命中 shared cache），再按 RuntimeSourceRoots 等过滤。
 * 注意：返回的相对路径都是 normalized posix 风格，方便和正则对账。
 */
function collectCodeStyleFiles(
  context: CheckRunContext,
  options: CollectCodeStyleFilesOptions = {}
): Array<{ absolutePath: string; relativePath: string }> {
  const extensions = new Set(['.ts', '.tsx'])
  const collected = context.files.collect(['src', 'packages'], extensions)
  const skip = options.includeAuxiliary
    ? (options.extraSkipPatterns ?? [])
    : [...SkippedFilePatterns, ...(options.extraSkipPatterns ?? [])]

  const runtimeOnly = options.runtimeOnly ?? true
  const excludePortable = options.excludePortableLibraries ?? true

  const result: Array<{ absolutePath: string; relativePath: string }> = []
  for (const absolutePath of collected) {
    const relativePath = toRelative(context, absolutePath)
    if (skip.some((pattern) => pattern.test(relativePath))) continue
    if (excludePortable && isPortableLibraryFile(relativePath)) continue
    if (options.frontendOnly && !FrontendSourceRoots.some((root) => relativePath.startsWith(root))) continue
    if (runtimeOnly && !RuntimeSourceRoots.some((root) => relativePath.startsWith(root))) continue
    result.push({ absolutePath, relativePath })
  }
  return result
}

/** 收集"扫描中文注释"用的源文件——比 runtime 更宽，包含 scripts、整个 packages。 */
function collectChineseTextFiles(
  context: CheckRunContext
): Array<{ absolutePath: string; relativePath: string }> {
  const extensions = new Set(['.ts', '.tsx'])
  const collected = context.files.collect(['src', 'packages'], extensions)
  const result: Array<{ absolutePath: string; relativePath: string }> = []
  for (const absolutePath of collected) {
    const relativePath = toRelative(context, absolutePath)
    if (SkippedFilePatterns.some((pattern) => pattern.test(relativePath))) continue
    if (ChineseTextExtraSkipPatterns.some((pattern) => pattern.test(relativePath))) continue
    if (isPortableLibraryFile(relativePath)) continue
    result.push({ absolutePath, relativePath })
  }
  return result
}

/** 解析或复用 AST（按 absolute path 跨 check 缓存）。 */
function getCachedSourceFile(context: CheckRunContext, info: { absolutePath: string }): ts.SourceFile {
  return context.cache.memo(`ts-source:${info.absolutePath}`, () => {
    const text = context.cache.readSource(info.absolutePath)
    return ts.createSourceFile(
      info.absolutePath,
      text,
      ts.ScriptTarget.Latest,
      /* setParentNodes */ true,
      scriptKindFor(info.absolutePath)
    )
  })
}

/** 把绝对路径转 root-relative 的 posix 字符串。 */
function toRelative(context: CheckRunContext, absolutePath: string): string {
  const root = context.rootDir.replaceAll('\\', '/')
  const normalized = absolutePath.replaceAll('\\', '/')
  if (normalized.startsWith(`${root}/`)) return normalized.slice(root.length + 1)
  if (normalized === root) return ''
  return normalized
}

/** 取节点首行（1-based）。 */
function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
}

/** 节点首列（1-based）。 */
function columnOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).character + 1
}

/** 取节点源文本（截断到 max 字符，便于错误信息）。 */
function snippetOf(sourceFile: ts.SourceFile, node: ts.Node, max = 80): string {
  const text = node.getText(sourceFile).replaceAll(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** 遍历整棵 AST，对每个节点回调 visitor。 */
function walk(node: ts.Node, visitor: (n: ts.Node) => void): void {
  visitor(node)
  ts.forEachChild(node, (child) => walk(child, visitor))
}

function isPortableLibraryFile(relativePath: string): boolean {
  return PortableLibraryPrefixes.some((prefix) => relativePath.startsWith(prefix))
}

function scriptKindFor(filePath: string): ts.ScriptKind {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.tsx') return ts.ScriptKind.TSX
  if (ext === '.jsx') return ts.ScriptKind.JSX
  if (ext === '.js' || ext === '.mjs') return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

export {
  ChineseTextExtraSkipPatterns,
  collectChineseTextFiles,
  collectCodeStyleFiles,
  columnOf,
  FrontendSourceRoots,
  getCachedSourceFile,
  isPortableLibraryFile,
  lineOf,
  PortableLibraryPrefixes,
  RuntimeSourceRoots,
  SkippedFilePatterns,
  snippetOf,
  toRelative,
  walk,
}
export type { SourceFileInfo }
