import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import { runWithDirectory } from './Helpers'
import { jsTsLanguageService } from './JsTsNavigation'
import {
  type FindImportersInput,
  type FindImportsInput,
  type FindReferencesInput,
  type FindSymbolsInput,
  type LanguageExportRecord,
  type LanguageImportRecord,
  type LanguageNavigationService,
  type LanguageReferenceRecord,
  languageServiceRegistry,
  type LanguageSymbolRecord,
  type LanguageToolsPlugin,
  type ListExportsInput,
} from './LanguageService'
import { pythonLanguageService } from './PythonNavigation'
import type { VelaTool } from './Types'

export const DefaultLimit = 100
export const DefaultMaxDepth = 12

export const builtinLanguageToolsPlugin: LanguageToolsPlugin = {
  id: 'builtin-language-services',
  label: 'Built-in language services',
  services: [jsTsLanguageService, pythonLanguageService],
}

languageServiceRegistry.install(builtinLanguageToolsPlugin)

export const extensionsSchema = z
  .array(z.string().min(1))
  .max(16)
  .optional()
  .describe(
    parameterDescription({
      description: '扩展名过滤。',
      usage: ['传不带点号的扩展名，如 ts、tsx、py。'],
      notes: ['省略时由已激活语言服务决定。'],
    })
  )

export const languageSchema = z
  .string()
  .optional()
  .describe(
    parameterDescription({
      description: '语言服务 id。',
      values: ['jsts：JavaScript 与 TypeScript。', 'python：Python。'],
      notes: ['省略时自动选择匹配的已激活服务。'],
    })
  )
export const limitSchema = z.number().int().positive().max(1000).optional().default(DefaultLimit).describe(
  parameterDescription({
    description: '最大返回条数。',
    notes: [`默认 ${DefaultLimit}，最大 1000。`],
  })
)
export const maxDepthSchema = z
  .number()
  .int()
  .nonnegative()
  .max(32)
  .optional()
  .default(DefaultMaxDepth)
  .describe(
    parameterDescription({
      description: '目录扫描最大深度。',
      notes: [`默认 ${DefaultMaxDepth}，最大 32。`],
    })
  )

export function normalizePath(input: string): string {
  return input.replace(/\\/g, '/').replace(/^\.\//, '')
}

export function normalizeExtension(input: string): string {
  return input.trim().replace(/^\./, '').toLowerCase()
}

export function pathExtension(input: string): string {
  const normalized = normalizePath(input)
  const match = normalized.match(/\.([^.\\/]+)$/)
  return match?.[1]?.toLowerCase() ?? ''
}

export function serviceMatchesExtensions(
  service: LanguageNavigationService,
  extensions?: string[]
): boolean {
  if (!extensions || extensions.isEmpty) return true
  const requested = new Set(extensions.map(normalizeExtension))
  return service.extensions.some((extension) => requested.has(normalizeExtension(extension)))
}

export function selectLanguageServices(input: {
  language?: string
  path?: string
  targetPath?: string
  extensions?: string[]
}): LanguageNavigationService[] {
  const services = languageServiceRegistry.listServices()
  if (input.language) {
    const service = languageServiceRegistry.getService(input.language)
    return service ? [service] : []
  }

  const concretePath = input.targetPath ?? input.path
  const extension = concretePath ? pathExtension(concretePath) : ''
  if (extension) {
    const matched = services.filter((service) =>
      service.extensions.map(normalizeExtension).includes(extension)
    )
    if (!matched.isEmpty) return matched
  }

  return services.filter((service) => serviceMatchesExtensions(service, input.extensions))
}

export function summarizeServices(
  services: LanguageNavigationService[]
): Array<{ id: string; label: string }> {
  return services.map((service) => ({ id: service.id, label: service.label }))
}

export function mergeTruncated(
  results: Array<{ truncated?: boolean; fileListTruncated?: boolean }>
): boolean {
  return results.some((result) => result.truncated || result.fileListTruncated)
}

export async function analyzeImpactWithService(
  service: LanguageNavigationService,
  input: {
    symbol: string
    path?: string
    declarationPath?: string
    kinds?: string[]
    limit?: number
    extensions?: string[]
    maxDepth?: number
  },
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1]
): Promise<{
  language: string
  definitions: LanguageSymbolRecord[]
  definitionCount: number
  references: LanguageReferenceRecord[]
  referenceCount: number
  importers: LanguageImportRecord[]
  importerCount: number
  relatedTestPaths: string[]
  truncated: boolean
}> {
  const limit = input.limit ?? DefaultLimit
  const definitions = await service.findSymbols(ctx, {
    query: input.symbol,
    path: input.declarationPath ?? input.path,
    kinds: input.kinds,
    extensions: input.extensions,
    maxDepth: input.maxDepth,
    exportedOnly: false,
    exact: true,
    limit,
  })
  const references = await service.findReferences(ctx, {
    symbol: input.symbol,
    path: input.path,
    extensions: input.extensions,
    exactWord: true,
    limit,
  })
  const targetPaths = [
    ...new Set(
      [input.declarationPath, ...definitions.symbols.map((symbol) => symbol.path)].filter(
        Boolean
      ) as string[]
    ),
  ]
  const importerRecords: LanguageImportRecord[] = []
  for (const targetPath of targetPaths.slice(0, 10)) {
    const importers = await service.findImporters(ctx, {
      targetPath,
      path: input.path,
      includeReExports: true,
      extensions: input.extensions,
      maxDepth: input.maxDepth,
      limit,
    })
    importerRecords.push(...importers.importers)
  }
  const seenImporters = new Set<string>()
  const importers = importerRecords.filter((record) => {
    const key = `${record.language}:${record.path}:${record.line}:${record.specifier}`
    if (seenImporters.has(key)) return false
    seenImporters.add(key)
    return true
  })
  const relatedTestPaths = [
    ...new Set(
      [
        ...references.references.map((reference) => reference.path),
        ...importers.map((record) => record.path),
      ].filter(
        (path) =>
          /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(path) ||
          /\.(?:test|spec)\.py$/i.test(path) ||
          /(?:^|\/)__tests__\//.test(path) ||
          /(?:^|\/)tests?\//.test(path)
      )
    ),
  ].slice(0, 50)

  return {
    language: service.id,
    definitions: definitions.symbols,
    definitionCount: definitions.symbolCount,
    references: references.references,
    referenceCount: references.referenceCount,
    importers: importers.slice(0, limit),
    importerCount: importers.length,
    relatedTestPaths,
    truncated:
      definitions.truncated ||
      references.truncated ||
      definitions.fileListTruncated ||
      importers.length > limit,
  }
}
