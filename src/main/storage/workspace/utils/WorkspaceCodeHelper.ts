import type {
  WorkspaceCodeSymbol,
  WorkspaceCodeSymbolKind,
  WorkspaceImportRecord,
  WorkspaceFindSymbolsOptions,
} from '@shared/types'
import { dirname, normalize, resolve, sep } from 'path'

const DEFAULT_CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']

interface SymbolPattern {
  kind: Exclude<WorkspaceCodeSymbolKind, 'export'>
  regex: RegExp
}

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

class WorkspaceCodeHelper {
  getCodeExtensions(extensions?: string[]): string[] {
    const source = extensions?.length ? extensions : DEFAULT_CODE_EXTENSIONS
    return source.map((extension) =>
      extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`)
  }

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

  extractImports(path: string, content: string): WorkspaceImportRecord[] {
    const records: WorkspaceImportRecord[] = []
    const lines = content.split(/\r?\n/)

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]
      const lineNumber = index + 1

      for (const match of line.matchAll(/(?:^|\s)import(?:[\s\w{},*$]+from\s*)?['"]([^'"]+)['"]/g)) {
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

  matchesSymbolFilters(
    symbol: WorkspaceCodeSymbol,
    options: WorkspaceFindSymbolsOptions,
  ): boolean {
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

  createReferenceQuery(symbol: string, exactWord: boolean): { query: string; regex: boolean } {
    return exactWord
      ? { query: `\\b${this.escapeRegExp(symbol)}\\b`, regex: true }
      : { query: symbol, regex: false }
  }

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

  matchesImporterTarget(
    importerPath: string,
    specifier: string,
    targetPath: string,
  ): boolean {
    return this.createImportTargetCandidates(importerPath, specifier).includes(targetPath)
  }

  normalizeWorkspacePath(path: string): string {
    return normalize(path.split('/').join(sep)).split(sep).join('/')
  }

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
        const aliasParts = part.split(/\s+as\s+/i).map((value) => value.trim()).filter(Boolean)
        return aliasParts[aliasParts.length - 1] ?? ''
      })
      .filter(Boolean)
  }

  private escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }

  private createImportRecord(
    path: string,
    line: number,
    sourceLine: string,
    specifier: string,
    kind: WorkspaceImportRecord['kind'],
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

  private isRelativeImport(specifier: string): boolean {
    return specifier.startsWith('./') || specifier.startsWith('../')
  }
}

export { WorkspaceCodeHelper }
