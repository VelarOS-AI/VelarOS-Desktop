import { defineCheck } from '@velaros/arch-guard/core'
import { toRelativePosix } from '@velaros/arch-guard/utils'
import { forEachComment, getLineNumber, parseSourceFile } from '@velaros/arch-guard/utils'

import { collectSourceFilesForCheck } from '../_helpers'

/**
 * 通用规则：职责注释漂移检查。
 *
 * 用一份数据驱动规则表，扫描源码注释中"已经被迁走的旧职责描述"。
 *
 * options.rules: Array<{
 *   id: string                     // 规则唯一标识
 *   scopes: string[]               // 相对路径前缀；只在这些范围生效
 *   stalePatterns: RegExp[] | string[]   // 命中即视为漂移
 *   guidance: string               // 推荐的当前职责描述
 * }>
 *
 * 命中时报告 file:line + rule.id + guidance，便于改写。
 */
const responsibilityCommentDrift = defineCheck({
  id: 'comments/responsibility-comment-drift',
  title: 'Responsibility Comment Drift',
  description: '按规则表扫描源码注释，命中已迁移走的旧职责描述时提示改写。',
  verifies: [
    '规则表的每一条规则都按 scopes 限定生效范围。',
    '命中时报告 file:line + rule.id + 当前职责提示。',
  ],
  tags: ['comments'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const rules = parseRules(context.options.rules)
    if (rules.length === 0) return

    const files = collectSourceFilesForCheck(context, {
      roots: context.options.roots as readonly string[] | undefined,
      extensions: context.options.extensions as readonly string[] | undefined,
      include: context.options.include as readonly string[] | undefined,
      exclude: context.options.exclude as readonly string[] | undefined,
    })

    const section = report.section('Responsibility comment drift')

    for (const file of files) {
      const relativeFile = toRelativePosix(context.rootDir, file)
      const applicableRules = rules.filter((rule) =>
        rule.scopes.some((scope) => relativeFile.startsWith(scope))
      )
      if (applicableRules.length === 0) continue

      const source = context.cache.readSource(file)
      const sourceFile = parseSourceFile(file, source)

      forEachComment(sourceFile, source, (commentText, tokenPos) => {
        const rule = applicableRules.find((r) =>
          r.stalePatterns.some((pattern) => pattern.test(commentText))
        )
        if (!rule) return
        const line = getLineNumber(sourceFile, tokenPos)
        const preview = commentText.slice(0, 140)
        section.add({
          ruleId: rule.id,
          message: `${relativeFile}:${line}: 注释命中已迁移职责规则 ${rule.id}："${preview}"。${rule.guidance}`,
          file: relativeFile,
          line,
          suggestion: rule.guidance,
          fingerprintInput: `${relativeFile}::${rule.id}::${preview}`,
        })
      })
    }
  },
})

interface DriftRule {
  id: string
  scopes: readonly string[]
  stalePatterns: readonly RegExp[]
  guidance: string
}

function parseRules(value: unknown): DriftRule[] {
  if (!Array.isArray(value)) return []
  const result: DriftRule[] = []
  for (const item of value as readonly unknown[]) {
    if (typeof item !== 'object' || item === null) continue
    const raw = item as {
      id?: unknown
      scopes?: unknown
      stalePatterns?: unknown
      guidance?: unknown
    }
    if (
      typeof raw.id !== 'string' ||
      !Array.isArray(raw.scopes) ||
      !raw.scopes.every((s) => typeof s === 'string') ||
      !Array.isArray(raw.stalePatterns) ||
      typeof raw.guidance !== 'string'
    ) {
      continue
    }
    const patterns: RegExp[] = []
    for (const pattern of raw.stalePatterns) {
      if (pattern instanceof RegExp) patterns.push(pattern)
      else if (typeof pattern === 'string') patterns.push(new RegExp(pattern))
    }
    if (patterns.length === 0) continue
    result.push({
      id: raw.id,
      scopes: raw.scopes,
      stalePatterns: patterns,
      guidance: raw.guidance,
    })
  }
  return result
}

export { responsibilityCommentDrift }
