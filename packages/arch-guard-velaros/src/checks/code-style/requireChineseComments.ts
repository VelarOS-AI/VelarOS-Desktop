import ts from 'typescript'

import type { CheckReportSection } from '@velaros/arch-guard'
import { defineCheck } from '@velaros/arch-guard'

import { collectChineseTextFiles, getCachedSourceFile, walk } from './_shared'

const EnglishWordPattern = /[A-Za-z][A-Za-z'-]*/g
const CjkTextPattern = /[\u3400-\u9FFF]/
const EnglishProseWordThreshold = 5
const MixedTextEnglishWordThreshold = 10

/**
 * 注释和散文式字符串说明文案要求使用中文（团队规范）。
 *
 * 启发式判定"算英文说明文案"：
 *   - 全大写常量名（XXX_YYY）不算
 *   - 单 token、像路径/标识符/版本号的不算
 *   - 至少要有 ENGLISH_PROSE_WORD_THRESHOLD 个英文 word（> 1 字符）
 *   - 如果同时含中文，要更宽松（MIXED_TEXT_ENGLISH_WORD_THRESHOLD）才报，避免把中文段里的英文术语误伤
 *
 * 跳过 module specifier、property name、纯类型上下文的字符串字面量。
 */
const requireChineseComments = defineCheck({
  id: 'velaros/code-style/require-chinese-comments',
  title: 'Require Chinese in explanatory comments and strings',
  description: '说明性注释与散文式字符串文案必须使用中文（技术词可保留少量英文）。',
  verifies: [
    '扫描所有注释；只在被判为"英文 prose"时报告。',
    '扫描所有 string literal / no-substitution template；跳过 import/export/property name/纯类型场景。',
  ],
  tags: ['code-style', 'i18n', 'documentation'],
  defaultSeverity: 'warning',
  run({ context, report }) {
    const section = report.section('Chinese explanatory text')
    const scanStrings = context.options.scanStrings === true
    for (const info of collectChineseTextFiles(context)) {
      const sourceFile = getCachedSourceFile(context, info)
      scanComments(sourceFile, info.relativePath, section)
      if (scanStrings) {
        walk(sourceFile, (node) => scanStringLiteralNode(sourceFile, info.relativePath, node, section))
      }
    }
  },
})

function scanComments(
  sourceFile: ts.SourceFile,
  relativePath: string,
  section: CheckReportSection
): void {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    /* skipTrivia */ false,
    sourceFile.languageVariant,
    sourceFile.text
  )
  while (scanner.scan() !== ts.SyntaxKind.EndOfFileToken) {
    const token = scanner.getToken()
    if (token !== ts.SyntaxKind.SingleLineCommentTrivia && token !== ts.SyntaxKind.MultiLineCommentTrivia) {
      continue
    }
    const text = normalizeCommentText(scanner.getTokenText())
    emitIfEnglishProse(sourceFile, relativePath, scanner.getTokenPos(), 'comment', text, section)
  }
}

function scanStringLiteralNode(
  sourceFile: ts.SourceFile,
  relativePath: string,
  node: ts.Node,
  section: CheckReportSection
): void {
  if (!isInspectableStringLiteral(node)) return
  const text = ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : undefined
  if (text === undefined) return
  emitIfEnglishProse(sourceFile, relativePath, node.getStart(sourceFile), 'string', text, section)
}

function emitIfEnglishProse(
  sourceFile: ts.SourceFile,
  relativePath: string,
  position: number,
  kind: 'comment' | 'string',
  text: string,
  section: CheckReportSection
): void {
  if (!isEnglishProse(text)) return
  const line = sourceFile.getLineAndCharacterOfPosition(position).line + 1
  const preview = normalize(text).slice(0, 120)
  const label = kind === 'comment' ? '注释' : '字符串'
  section.add({
    ruleId: `english-${kind}`,
    file: relativePath,
    line,
    message: `${relativePath}:${line}: ${label}包含英文说明文案 "${preview}"。说明文案必须使用中文；必要时只保留少量技术英文词。`,
    fingerprintInput: `${relativePath}::${kind}::${preview}`,
  })
}

function isEnglishProse(value: string): boolean {
  const normalized = normalize(value)
  if (!normalized) return false
  if (isCodeLikeText(normalized)) return false
  if (/^[A-Z0-9_]+$/.test(normalized)) return false
  if (!/\s/.test(normalized) && /^[\w@./:#-]+$/.test(normalized)) return false
  const proseText = stripTechnicalFragments(normalized)
  if (!proseText) return false
  const wordCount = countEnglishWords(proseText)
  if (wordCount < EnglishProseWordThreshold) return false
  return CjkTextPattern.test(proseText) ? wordCount >= MixedTextEnglishWordThreshold : true
}

function countEnglishWords(value: string): number {
  return [...value.matchAll(EnglishWordPattern)].filter((match) => match[0].length > 1).length
}

function normalize(value: string): string {
  return value.replaceAll(/\s+/g, ' ').trim()
}

function isCodeLikeText(value: string): boolean {
  return (
    /\bimport\s+[\s\S]*\bfrom\b/.test(value) ||
    /\bexport\s+(?:function|const|class|type|interface)\b/.test(value) ||
    /^[{[]/.test(value) ||
    /=>|<\/?[A-Z][A-Za-z0-9]*(?:\s|>|\/>)/.test(value)
  )
}

function stripTechnicalFragments(value: string): string {
  return value
    .replaceAll(/`[^`]*`/g, ' ')
    .replaceAll(/['"](?:@?[\w./:-]+|[A-Za-z_$][\w$]*)['"]/g, ' ')
    .replaceAll(/\b[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+\b/g, ' ')
    .replaceAll(/\b[A-Za-z_$][\w$]*\([^)]*\)/g, ' ')
    .replaceAll(/\b[A-Z][A-Za-z0-9_]*(?:[A-Z][a-z0-9]+)+\b/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim()
}

function normalizeCommentText(raw: string): string {
  return raw
    .replace(/^\/\//, '')
    .replace(/^\/\*/, '')
    .replace(/\*\/$/, '')
    .split('\n')
    .map((line) => line.replace(/^\s*\*\s?/, '').trim())
    .join(' ')
}

function isInspectableStringLiteral(node: ts.Node): boolean {
  if (!ts.isStringLiteralLike(node) && !ts.isNoSubstitutionTemplateLiteral(node)) return false
  if (isModuleSpecifier(node)) return false
  if (isPropertyName(node)) return false
  if (isOnlyInTypeContext(node)) return false
  return true
}

function isModuleSpecifier(node: ts.Node): boolean {
  const parent = node.parent
  if (!parent) return false
  if (ts.isImportDeclaration(parent) && parent.moduleSpecifier === node) return true
  if (ts.isExportDeclaration(parent) && parent.moduleSpecifier === node) return true
  if (ts.isImportTypeNode(parent) && parent.argument === node) return true
  return false
}

function isPropertyName(node: ts.Node): boolean {
  const parent = node.parent
  if (!parent) return false
  return (
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isPropertyDeclaration(parent) && parent.name === node) ||
    (ts.isMethodDeclaration(parent) && parent.name === node) ||
    (ts.isGetAccessorDeclaration(parent) && parent.name === node) ||
    (ts.isSetAccessorDeclaration(parent) && parent.name === node)
  )
}

function isOnlyInTypeContext(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent
  while (current) {
    if (
      ts.isLiteralTypeNode(current) ||
      ts.isTypeReferenceNode(current) ||
      ts.isUnionTypeNode(current) ||
      ts.isTypeAliasDeclaration(current) ||
      ts.isInterfaceDeclaration(current)
    ) {
      return true
    }
    if (
      ts.isExpressionStatement(current) ||
      ts.isVariableDeclaration(current) ||
      ts.isReturnStatement(current)
    ) {
      return false
    }
    current = current.parent
  }
  return false
}

export { requireChineseComments }
