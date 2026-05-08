import type {
  WorkspaceCodeSymbol,
  WorkspaceCodeSymbolKind,
  WorkspaceImportRecord,
  WorkspaceFindSymbolsOptions,
} from '@shared/types'
import { dirname, normalize, resolve, sep } from 'path'

// 当前轻量索引优先覆盖 JS/TS 生态常见代码文件。
const DEFAULT_CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']

/** 一类代码符号的行级正则模式。 */
interface SymbolPattern {
  kind: Exclude<WorkspaceCodeSymbolKind, 'export'>
  regex: RegExp
}

// 这里是轻量级启发式解析，不追求完整 AST，只负责快速定位常见声明。
const SYMBOL_PATTERNS: SymbolPattern[] = [
  {
    kind: 'function',
    regex: /^\s*(export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
  },
  {
    kind: 'class',
    regex: /^\s*(export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/,
  },
  {
    kind: 'interface',
    regex: /^\s*(export\s+)?interface\s+([A-Za-z_$][\w$]*)/,
  },
  {
    kind: 'type',
    regex: /^\s*(export\s+)?type\s+([A-Za-z_$][\w$]*)/,
  },
  {
    kind: 'enum',
    regex: /^\s*(export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/,
  },
  {
    kind: 'variable',
    regex: /^\s*(export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/,
  },
]

/**
 * 代码结构辅助器。
 *
 * 通过简单正则提取 JS/TS 的符号、导入和导出，用于搜索、影响分析和代码导航。
 * 这不是语言服务器，优先换取低成本和跨文件快速扫描。
 */
class WorkspaceCodeHelper {
  /** 标准化代码扩展名，调用方未传时使用默认 JS/TS 扩展。 */
  getCodeExtensions(extensions?: string[]): string[] {
    const source = extensions?.length ? extensions : DEFAULT_CODE_EXTENSIONS
    return source.map((extension) =>
      extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`
    )
  }

  /**
   * 从文件内容中提取符号。
   *
   * 逐行匹配声明模式，同时识别 `export { Foo }` 形式的命名导出。
   */
  extractSymbols(path: string, content: string): WorkspaceCodeSymbol[] {
    const symbols: WorkspaceCodeSymbol[] = []
    const lines = content.split(/\r?\n/)

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]
      const lineNumber = index + 1

      for (const pattern of SYMBOL_PATTERNS) {
        const match = pattern.regex.exec(line)
        if (!match) {
          continue
        }

        const name = match[2]
        symbols.push({
          path,
          name,
          kind: pattern.kind,
          line: lineNumber,
          column: line.indexOf(name) + 1,
          exported: !!match[1],
        })
      }

      for (const exportName of this.extractNamedExports(line)) {
        symbols.push({
          path,
          name: exportName,
          kind: 'export',
          line: lineNumber,
          column: line.indexOf(exportName) + 1,
          exported: true,
        })
      }
    }

    return symbols
  }

  /**
   * 从文件中提取 import/export-from/dynamic-import/require。
   *
   * 返回记录保留行列号和是否相对导入，便于后续映射到工作区文件。
   */
  extractImports(path: string, content: string): WorkspaceImportRecord[] {
    const records: WorkspaceImportRecord[] = []
    const lines = content.split(/\r?\n/)

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]
      const lineNumber = index + 1

      for (const match of line.matchAll(
        /(?:^|\s)import(?:[\s\w{},*$]+from\s*)?['"]([^'"]+)['"]/g
      )) {
        const specifier = match[1]
        records.push(this.createImportRecord(path, lineNumber, line, specifier, 'import'))
      }

      for (const match of line.matchAll(/(?:^|\s)export\s+\{[^}]+\}\s+from\s+['"]([^'"]+)['"]/g)) {
        const specifier = match[1]
        records.push(this.createImportRecord(path, lineNumber, line, specifier, 'export-from'))
      }

      for (const match of line.matchAll(/(?:^|\s)import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        const specifier = match[1]
        records.push(this.createImportRecord(path, lineNumber, line, specifier, 'dynamic-import'))
      }

      for (const match of line.matchAll(/(?:^|\s)require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        const specifier = match[1]
        records.push(this.createImportRecord(path, lineNumber, line, specifier, 'require'))
      }
    }

    return records
  }

  /** 判断符号是否满足名称、导出状态和类型过滤。 */
  matchesSymbolFilters(symbol: WorkspaceCodeSymbol, options: WorkspaceFindSymbolsOptions): boolean {
    const query = options.query?.trim().toLowerCase()
    if (query && !symbol.name.toLowerCase().includes(query)) {
      return false
    }

    if (options.exportedOnly && !symbol.exported) {
      return false
    }

    if (options.kinds?.length && !options.kinds.includes(symbol.kind)) {
      return false
    }

    return true
  }

  /** 构造引用搜索 query；exactWord 会用单词边界正则包住符号名。 */
  createReferenceQuery(symbol: string, exactWord: boolean): { query: string; regex: boolean } {
    return exactWord
      ? { query: `\\b${this.escapeRegExp(symbol)}\\b`, regex: true }
      : { query: symbol, regex: false }
  }

  /**
   * 根据 import specifier 推断可能的目标路径。
   *
   * 覆盖无扩展名导入和 index 文件导入，返回统一的 portable path。
   */
  createImportTargetCandidates(sourcePath: string, specifier: string): string[] {
    if (!this.isRelativeImport(specifier)) {
      return []
    }

    const normalizedSourcePath = sourcePath.split('/').join(sep)
    const sourceDirectory = dirname(normalizedSourcePath)
    const resolvedBase = normalize(resolve(sourceDirectory, specifier))
    const candidatePaths = new Set<string>([
      resolvedBase,
      `${resolvedBase}.ts`,
      `${resolvedBase}.tsx`,
      `${resolvedBase}.js`,
      `${resolvedBase}.jsx`,
      `${resolvedBase}.mts`,
      `${resolvedBase}.cts`,
      `${resolvedBase}.mjs`,
      `${resolvedBase}.cjs`,
      normalize(resolve(resolvedBase, 'index.ts')),
      normalize(resolve(resolvedBase, 'index.tsx')),
      normalize(resolve(resolvedBase, 'index.js')),
      normalize(resolve(resolvedBase, 'index.jsx')),
    ])

    return Array.from(candidatePaths).map((candidate) => candidate.split(sep).join('/'))
  }

  /** 判断某条相对导入是否指向目标文件。 */
  matchesImporterTarget(importerPath: string, specifier: string, targetPath: string): boolean {
    return this.createImportTargetCandidates(importerPath, specifier).includes(targetPath)
  }

  /** 标准化工作区路径分隔符，便于不同平台比较。 */
  normalizeWorkspacePath(path: string): string {
    return normalize(path.split('/').join(sep)).split(sep).join('/')
  }

  /** 解析 `export { A, B as C }` 中实际导出的名字。 */
  private extractNamedExports(line: string): string[] {
    const match = /^\s*export\s*\{\s*([^}]+)\s*\}(?:\s*from\s+['"][^'"]+['"])?/.exec(line)
    if (!match) {
      return []
    }

    return match[1]
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const aliasParts = part
          .split(/\s+as\s+/i)
          .map((value) => value.trim())
          .filter(Boolean)
        return aliasParts[aliasParts.length - 1] ?? ''
      })
      .filter(Boolean)
  }

  /** 把符号名转义成正则字面量。 */
  private escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  /** 构造一条 import 记录，列号指向 specifier 开始位置。 */
  private createImportRecord(
    path: string,
    line: number,
    sourceLine: string,
    specifier: string,
    kind: WorkspaceImportRecord['kind']
  ): WorkspaceImportRecord {
    return {
      path,
      line,
      column: sourceLine.indexOf(specifier) + 1,
      kind,
      specifier,
      isRelative: this.isRelativeImport(specifier),
    }
  }

  /** 只有 ./ 和 ../ 导入能被映射回工作区内文件。 */
  private isRelativeImport(specifier: string): boolean {
    return specifier.startsWith('./') || specifier.startsWith('../')
  }
}

export { WorkspaceCodeHelper }
