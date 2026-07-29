import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import { matchesAnyGlob } from '@velaros-ai/arch-guard/plugin'
import { createAliasResolver, extractImports, type ImportAlias } from '@velaros-ai/arch-guard/plugin'
import { toRelativePosix } from '@velaros-ai/arch-guard/plugin'

import { collectSourceFilesForCheck, readOption } from '../_helpers'

/**
 * 通用规则：基于声明式分层的跨层 import 检查。
 *
 * options:
 *   - `aliases`: ImportAlias[]，用于把 `@xxx/...` 解析成绝对路径。
 *   - `layers`: Record<layerName, glob[]>，把项目目录归到逻辑分层。
 *   - `rules`: Record<sourceLayer, { cannotImport: string[] }>，禁止规则。
 *     支持 layer 名通配："main-*" 会匹配所有以 main- 开头的分层。
 *   - `include` / `exclude`: 限定扫描文件 glob。
 *
 * 不依赖任何项目命名，所有分层定义来自配置。
 */
const layerBoundaries = defineCheck({
  id: 'imports/layer-boundaries',
  title: 'Layer Boundaries',
  description: '按声明式分层规则检查跨层 import；分层与禁止规则全部从配置读取。',
  verifies: [
    'options.layers 把项目目录映射成命名分层。',
    'options.rules 描述每个 sourceLayer 不能 import 的 targetLayer 集合。',
    '命中时报告 source 文件、specifier、source/target 分层和禁止原因。',
  ],
  tags: ['imports', 'boundaries'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const aliases = readOption<readonly ImportAlias[]>(
      context,
      'aliases',
      [],
      isImportAliasArray
    )
    const layers = readOption<Record<string, readonly string[]>>(
      context,
      'layers',
      {},
      isLayerMap
    )
    const rules = readOption<Record<string, { cannotImport: readonly string[] }>>(
      context,
      'rules',
      {},
      isLayerRules
    )

    if (Object.keys(layers).length === 0 || Object.keys(rules).length === 0) return

    const resolveImport = createAliasResolver({ rootDir: context.rootDir, aliases })

    const files = collectSourceFilesForCheck(context, {
      include: context.options.include as readonly string[] | undefined,
      exclude: context.options.exclude as readonly string[] | undefined,
    })

    const section = report.section('Cross-layer imports')

    for (const file of files) {
      const sourceLayer = detectLayer(file, context.rootDir, layers)
      if (!sourceLayer) continue
      const rule = rules[sourceLayer]
      if (!rule) continue
      const cannotImport = expandLayerPatterns(rule.cannotImport, Object.keys(layers))

      const source = context.cache.readSource(file)
      for (const specifier of extractImports(source)) {
        const resolved = resolveImport(file, specifier)
        if (!resolved) continue
        const targetLayer = detectLayer(resolved, context.rootDir, layers)
        if (!targetLayer) continue
        if (cannotImport.has(targetLayer)) {
          const fromRel = toRelativePosix(context.rootDir, file)
          section.add({
            ruleId: 'forbidden-cross-layer',
            message: `${fromRel} (${sourceLayer}) cannot import "${specifier}" → ${targetLayer}.`,
            file: fromRel,
            suggestion: `Move shared types to a layer that ${sourceLayer} is allowed to consume, or invert the dependency.`,
            fingerprintInput: `${fromRel}::${sourceLayer}->${targetLayer}::${specifier}`,
            data: { sourceLayer, targetLayer, specifier },
          })
        }
      }
    }
  },
})

function detectLayer(
  filePath: string,
  rootDir: string,
  layers: Record<string, readonly string[]>
): string | null {
  const relative = toRelativePosix(rootDir, filePath)
  for (const [layerName, globs] of Object.entries(layers)) {
    if (matchesAnyGlob(relative, globs)) return layerName
  }
  return null
}

function expandLayerPatterns(
  patterns: readonly string[],
  allLayerNames: readonly string[]
): Set<string> {
  const result = new Set<string>()
  for (const pattern of patterns) {
    if (!pattern.includes('*')) {
      result.add(pattern)
      continue
    }
    const regex = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)
    for (const name of allLayerNames) {
      if (regex.test(name)) result.add(name)
    }
  }
  return result
}

function isImportAliasArray(value: unknown): value is readonly ImportAlias[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as ImportAlias).prefix === 'string' &&
        typeof (item as ImportAlias).target === 'string'
    )
  )
}

function isLayerMap(value: unknown): value is Record<string, readonly string[]> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(
      (entry) => Array.isArray(entry) && entry.every((g) => typeof g === 'string')
    )
  )
}

function isLayerRules(
  value: unknown
): value is Record<string, { cannotImport: readonly string[] }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return Object.values(value).every(
    (entry) =>
      typeof entry === 'object' &&
      entry !== null &&
      Array.isArray((entry as { cannotImport?: unknown }).cannotImport)
  )
}

export { layerBoundaries }
