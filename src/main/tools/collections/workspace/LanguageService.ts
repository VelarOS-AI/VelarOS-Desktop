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

// ── 语言导航共享脚手架(战役四 C4-2):此前 JsTs/Python/LanguageNavigation 三份
// 逐行同构拷贝(~150行)。放本文件是因为两侧服务已依赖它,反向放 LanguageNavigation
// 会与服务注册成环。语言差异(默认扩展名表)走参数,不复制函数。

export const DefaultNavigationMaxDepth = 12
export const MaxReadableSourceBytes = 1_000_000

export interface SourceFileSelection {
  path?: string
  extensions?: string[]
  maxDepth?: number
  maxFiles?: number
}

export function normalizeSourcePath(input: string): string {
  return input.replace(/\\/g, '/').replace(/^\.\//, '')
}

export function normalizeExtension(input: string): string {
  return input.trim().replace(/^\./, '').toLowerCase()
}

export function normalizeExtensionsWithDefault(
  input: LooseOptional<string[]>,
  defaults: readonly string[]
): string[] {
  const source = input && !input.isEmpty ? input : [...defaults]
  return [...new Set(source.map(normalizeExtension).filter(Boolean))]
}

export function sourceFileExtension(filePath: string): string {
  const normalized = normalizeSourcePath(filePath)
  const match = normalized.match(/\.([^.\\/]+)$/)
  return match?.[1]?.toLowerCase() ?? ''
}

export function hasMatchingExtension(filePath: string, extensions: string[]): boolean {
  return extensions.includes(sourceFileExtension(filePath))
}

export function compactStatement(input: string): string {
  const compact = input.replace(/\s+/g, ' ').trim()
  return compact.length > 240 ? `${compact.slice(0, 237)}...` : compact
}

export function lineAt(content: string, line: number): string {
  return content.split(/\r?\n/)[Math.max(0, line - 1)] ?? ''
}

export async function collectSourceFiles(
  ctx: LanguageToolContext,
  input: SourceFileSelection,
  defaultExtensions: readonly string[]
): Promise<{ files: string[]; truncated: boolean }> {
  const kernel = await ctx.workspace.kernel()
  const extensions = normalizeExtensionsWithDefault(input.extensions, defaultExtensions)
  const selectedPath = optionalWhenLazy(input.path?.trim(), () => normalizeSourcePath(input.path!.trim()))

  if (selectedPath && hasMatchingExtension(selectedPath, extensions)) return { files: [selectedPath], truncated: false }

  const maxFiles = input.maxFiles ?? 2500
  const entries = await kernel.listFiles({
    path: selectedPath ?? '.',
    recursive: true,
    maxDepth: input.maxDepth ?? DefaultNavigationMaxDepth,
    maxFiles: maxFiles + 1,
  })
  const files = entries
    .filter((entry) => entry.type === 'file' && hasMatchingExtension(entry.path, extensions))
    .map((entry) => entry.path)
    .sort()

  return { files: files.slice(0, maxFiles), truncated: files.length > maxFiles }
}

export async function readSourceFile(
  ctx: LanguageToolContext,
  path: string
): Promise<Nullable<string>> {
  const kernel = await ctx.workspace.kernel()
  const result = await kernel.read({ path, maxBytes: MaxReadableSourceBytes })
  if (result.snapshot.isBinary || !result.content) return null
  return result.content
}
