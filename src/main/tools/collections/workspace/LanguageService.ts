import type { VelaTool } from './Types'

export type LanguageToolContext = Parameters<VelaTool<Record<string, never>>['execute']>[1]

export interface LanguageQueryInput extends Record<string, any> {
  path?: string
  limit?: number
  extensions?: string[]
  maxDepth?: number
}

export interface LanguageSymbolRecord {
  path: string
  name: string
  kind: string
  language: string
  container?: string
  line: number
  column: number
  exported: boolean
  adapterId?: string
}

export interface LanguageImportRecord {
  path: string
  line: number
  column: number
  language: string
  kind: string
  specifier: string
  isRelative: boolean
  isTypeOnly: boolean
  importedNames: string[]
  raw: string
  resolvedPath?: LooseOptional<string>
}

export interface LanguageExportRecord {
  path: string
  line: number
  column: number
  language: string
  name: string
  kind: string
  localName?: string
  source?: string
  reExport: boolean
}

export interface LanguageReferenceRecord {
  path: string
  line: number
  column: number
  language: string
  excerpt: string
}

export interface LanguageDiagnosticRecord {
  path: string
  line: number
  column: number
  endLine: number
  endColumn: number
  language: string
  severity: 'error' | 'warning' | 'info'
  message: string
  source: string
  code?: number
}

export interface LanguageSymbolResult {
  symbols: LanguageSymbolRecord[]
  symbolCount: number
  scannedFiles: number
  scannedSymbols: number
  fileListTruncated: boolean
  truncated: boolean
}

export interface LanguageExportResult {
  exports: LanguageExportRecord[]
  exportCount: number
  scannedFiles: number
  fileListTruncated: boolean
  truncated: boolean
}

export interface LanguageImportResult {
  imports: LanguageImportRecord[]
  importCount: number
  scannedFiles: number
  fileListTruncated: boolean
  truncated: boolean
}

export interface LanguageImporterResult {
  importers: LanguageImportRecord[]
  importerCount: number
  scannedFiles: number
  fileListTruncated: boolean
  truncated: boolean
}

export interface LanguageReferenceResult {
  references: LanguageReferenceRecord[]
  referenceCount: number
  scannedFiles: number
  truncated?: boolean
}

export interface LanguageDiagnosticsResult {
  diagnostics: LanguageDiagnosticRecord[]
  diagnosticCount: number
  scannedFiles: number
  truncated?: boolean
}

export interface FindSymbolsInput extends LanguageQueryInput {
  query?: string
  exportedOnly?: boolean
  kinds?: string[]
  exact?: boolean
}

export interface ListExportsInput extends LanguageQueryInput {
  query?: string
  includeReExports?: boolean
}

export interface FindImportsInput extends LanguageQueryInput {
  specifier?: string
  kind?: string
  includeExternal?: boolean
}

export interface FindReferencesInput extends LanguageQueryInput {
  symbol: string
  exactWord?: boolean
}

export interface FindImportersInput extends LanguageQueryInput {
  targetPath?: string
  specifier?: string
  includeReExports?: boolean
}

export interface LanguageDiagnosticsInput extends LanguageQueryInput {
  path: string
}

export interface LanguageNavigationService {
  id: string
  label: string
  extensions: readonly string[]
  findSymbols(ctx: LanguageToolContext, input: FindSymbolsInput): Promise<LanguageSymbolResult>
  listExports(ctx: LanguageToolContext, input: ListExportsInput): Promise<LanguageExportResult>
  findImports(ctx: LanguageToolContext, input: FindImportsInput): Promise<LanguageImportResult>
  findReferences(
    ctx: LanguageToolContext,
    input: FindReferencesInput
  ): Promise<LanguageReferenceResult>
  findImporters(
    ctx: LanguageToolContext,
    input: FindImportersInput
  ): Promise<LanguageImporterResult>
  getDiagnostics?(
    ctx: LanguageToolContext,
    input: LanguageDiagnosticsInput
  ): Promise<LanguageDiagnosticsResult>
}

export interface LanguageToolsPlugin {
  id: string
  label: string
  services: readonly LanguageNavigationService[]
}

class LanguageServiceRegistry {
  private readonly plugins = new Map<string, LanguageToolsPlugin>()
  private readonly services = new Map<string, LanguageNavigationService>()

  public install(plugin: LanguageToolsPlugin): void {
    this.plugins.set(plugin.id, plugin)
    for (const service of plugin.services) {
      this.services.set(service.id, service)
    }
  }

  public listServices(): LanguageNavigationService[] {
    return [...this.services.values()]
  }

  public getService(id: string): Nullable<LanguageNavigationService> {
    return toNullable(this.services.get(id))
  }
}

export const languageServiceRegistry = new LanguageServiceRegistry()
