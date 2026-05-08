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

/**
 * 轻量代码索引服务。
 *
 * 它不维护常驻索引，而是在需要时扫描工作区内的代码文件，提取符号、import 和引用。
 * 这样启动成本低，也能直接使用最新磁盘内容。
 */
class WorkspaceCodeStore {
  constructor(
    private readonly workspaceFileStore: WorkspaceFileStore,
    private readonly workspaceCodeHelper: WorkspaceCodeHelper
  ) {}

  /**
   * 查找类、函数、变量等代码符号。
   *
   * 流程是先用文件搜索缩小代码文件集合，再逐个读取并用 helper 提取符号；
   * limit 命中后立刻返回，避免大仓库里无界扫描。
   */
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
        // 过滤名称、类型、导出状态等条件，只把真正匹配的符号返回给上层。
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

  /** listExports 是 findSymbols 的一个特化入口，只返回导出的符号。 */
  async listExports(
    options: Omit<WorkspaceFindSymbolsOptions, 'exportedOnly'> = {}
  ): Promise<WorkspaceCodeSymbol[]> {
    return this.findSymbols({
      ...options,
      exportedOnly: true,
    })
  }

  /** 解析单个文件的 import；默认只返回相对导入，避免外部包噪声太多。 */
  async findImports(options: WorkspaceFindImportsOptions): Promise<WorkspaceImportRecord[]> {
    const file = await this.workspaceFileStore.readFile(options.path)
    const imports = this.workspaceCodeHelper.extractImports(file.path, file.content)
    return options.includeExternal ? imports : imports.filter((entry) => entry.isRelative)
  }

  /**
   * 查找谁导入了目标文件。
   *
   * 这里扫描候选代码文件里的相对 import，并把 specifier 解析到 targetPath 上；
   * 命中后返回 importer 记录，供影响分析继续向上游传播。
   */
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
        // 只有相对导入能稳定映射回工作区内的文件路径。
        if (!importRecord.isRelative) {
          continue
        }

        if (
          !this.workspaceCodeHelper.matchesImporterTarget(
            importRecord.path,
            importRecord.specifier,
            targetPath
          )
        ) {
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

  /**
   * 查找符号文本引用。
   *
   * 这是基于搜索的轻量引用查找，不等同于语言服务器语义引用；
   * exactWord 默认开启，减少短符号名误命中。
   */
  async findReferences(options: WorkspaceFindReferencesOptions): Promise<WorkspaceSearchMatch[]> {
    if (options.symbol.isBlank) {
      throw new AppError('VALIDATION', 'symbol 不能为空')
    }

    const referenceQuery = this.workspaceCodeHelper.createReferenceQuery(
      options.symbol,
      options.exactWord ?? true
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
