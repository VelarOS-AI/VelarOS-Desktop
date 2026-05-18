import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard'

import { collectChineseTextFiles, getCachedSourceFile, lineOf, walk } from './_shared'

const CjkTextPattern = /[\u3400-\u9FFF]/

/**
 * 每个 class 声明上方必须有"中文说明注释"概述整体职责。
 * 既缺注释也不行，注释里没有中文也不行。
 *
 * 范围：所有 TS 文件中的 class declaration（豁免 portable library 已在 _shared 处理）。
 */
const requireClassComment = defineCheck({
  id: 'velaros/code-style/require-class-comment',
  title: 'Require Chinese class doc-comments',
  description: '每个 class 声明上方必须有中文注释说明整体职责。',
  verifies: ['遍历 ClassDeclaration，检查 leading comment 是否存在且包含中文字符。'],
  tags: ['code-style', 'documentation'],
  defaultSeverity: 'warning',
  run({ context, report }) {
    const section = report.section('Class documentation')
    for (const info of collectChineseTextFiles(context)) {
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        if (!ts.isClassDeclaration(node)) return
        if (!isDocumentedSurfaceClass(node)) return
        const comment = leadingCommentText(sourceFile, node)
        if (comment && CjkTextPattern.test(comment)) return
        const className = node.name?.text ?? '<anonymous>'
        const reason = comment ? '上方注释没有中文说明' : '缺少上方说明注释'
        const line = lineOf(sourceFile, node)
        section.add({
          ruleId: 'class-missing-chinese-doc',
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: class ${className} ${reason}。每个 class 声明上方必须写中文注释说明整体职责。`,
          fingerprintInput: `${info.relativePath}::${className}::${comment ? 'non-chinese' : 'missing'}`,
        })
      })
    }
  },
})

function leadingCommentText(sourceFile: ts.SourceFile, node: ts.Node): string | undefined {
  const ranges = ts.getLeadingCommentRanges(sourceFile.text, node.getFullStart()) ?? []
  const range = ranges.at(-1)
  if (!range) return undefined
  return normalizeComment(sourceFile.text.slice(range.pos, range.end))
}

function normalizeComment(raw: string): string {
  return raw
    .replace(/^\/\//, '')
    .replace(/^\/\*/, '')
    .replace(/\*\/$/, '')
    .split('\n')
    .map((line) => line.replace(/^\s*\*\s?/, '').trim())
    .join(' ')
}

function isDocumentedSurfaceClass(node: ts.ClassDeclaration): boolean {
  if (isExported(node)) return true
  const name = node.name?.text
  return Boolean(name && /(?:Api|API|Client|Controller|Facade|Factory|Manager|Provider|Registry|Repository|Runtime|Service|Store)$/.test(name))
}

function isExported(node: ts.ClassDeclaration): boolean {
  return (
    node.modifiers?.some(
      (mod) => mod.kind === ts.SyntaxKind.ExportKeyword || mod.kind === ts.SyntaxKind.DefaultKeyword
    ) ?? false
  )
}

export { requireClassComment }
