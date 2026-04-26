import type {
  WorkspaceCodeSymbol,
  WorkspaceFindImportersOptions,
  WorkspaceFindImportsOptions,
  WorkspaceFindReferencesOptions,
  WorkspaceFindSymbolsOptions,
  WorkspaceImportRecord,
  WorkspaceSearchMatch,
} from '@shared/types'
import { AppError } from '@shared/error'
import type { WorkspaceFileStore } from './WorkspaceFileStore'
import type { WorkspaceCodeHelper } from './utils/WorkspaceCodeHelper'

const DEFAULT_SYMBOL_LIMIT = 50
const DEFAULT_REFERENCE_LIMIT = 100
const SYMBOL_SCAN_FILE_LIMIT = 500

class WorkspaceCodeStore {
  constructor(
    private readonly workspaceFileStore: WorkspaceFileStore,
    private readonly workspaceCodeHelper: WorkspaceCodeHelper,
  ) {}

  async findSymbols(options: WorkspaceFindSymbolsOptions = {}): Promise<WorkspaceCodeSymbol[]> {
    const limit = options.limit ?? DEFAULT_SYMBOL_LIMIT
    const entries = await this.workspaceFileStore.findFiles({
      path: options.path,
      extensions: this.workspaceCodeHelper.getCodeExtensions(options.extensions),
      limit: Math.max(limit * 10, SYMBOL_SCAN_FILE_LIMIT),
      maxDepth: 12,
    })

    const results: WorkspaceCodeSymbol[] = []
    for (const entry of entries) {
      const file = await this.workspaceFileStore.readFile(entry.path)
      const symbols = this.workspaceCodeHelper.extractSymbols(file.path, file.content)

      for (const symbol of symbols) {
        if (!this.workspaceCodeHelper.matchesSymbolFilters(symbol, options)) {
          continue
        }

        results.push(symbol)
        if (results.length >= limit) {
          return results
        }
      }
    }

    return results
  }

  async listExports(
    options: Omit<WorkspaceFindSymbolsOptions, 'exportedOnly'> = {},
  ): Promise<WorkspaceCodeSymbol[]> {
    return this.findSymbols({
      ...options,
      exportedOnly: true,
    })
  }

  async findImports(options: WorkspaceFindImportsOptions): Promise<WorkspaceImportRecord[]> {
    const file = await this.workspaceFileStore.readFile(options.path)
    const imports = this.workspaceCodeHelper.extractImports(file.path, file.content)
    return options.includeExternal ? imports : imports.filter((entry) => entry.isRelative)
  }

  async findImporters(options: WorkspaceFindImportersOptions): Promise<WorkspaceImportRecord[]> {
    const targetPath = this.workspaceCodeHelper.normalizeWorkspacePath(options.targetPath)
    const limit = options.limit ?? DEFAULT_REFERENCE_LIMIT
    const entries = await this.workspaceFileStore.findFiles({
      path: options.path,
      extensions: this.workspaceCodeHelper.getCodeExtensions(options.extensions),
      limit: Math.max(limit * 10, SYMBOL_SCAN_FILE_LIMIT),
      maxDepth: 12,
    })

    const results: WorkspaceImportRecord[] = []
    for (const entry of entries) {
      const file = await this.workspaceFileStore.readFile(entry.path)
      const imports = this.workspaceCodeHelper.extractImports(file.path, file.content)

      for (const importRecord of imports) {
        if (!importRecord.isRelative) {
          continue
        }

        if (!this.workspaceCodeHelper.matchesImporterTarget(importRecord.path, importRecord.specifier, targetPath)) {
          continue
        }

        results.push(importRecord)
        if (results.length >= limit) {
          return results
        }
      }
    }

    return results
  }

  async findReferences(options: WorkspaceFindReferencesOptions): Promise<WorkspaceSearchMatch[]> {
    if (options.symbol.isBlank) {
      throw new AppError('VALIDATION', 'symbol 不能为空')
    }

    const referenceQuery = this.workspaceCodeHelper.createReferenceQuery(
      options.symbol,
      options.exactWord ?? true,
    )

    return this.workspaceFileStore.searchInFiles({
      query: referenceQuery.query,
      path: options.path,
      limit: options.limit ?? DEFAULT_REFERENCE_LIMIT,
      caseSensitive: true,
      regex: referenceQuery.regex,
      extensions: this.workspaceCodeHelper.getCodeExtensions(options.extensions),
      maxResultsPerFile: 10,
    })
  }
}

export { WorkspaceCodeStore }
