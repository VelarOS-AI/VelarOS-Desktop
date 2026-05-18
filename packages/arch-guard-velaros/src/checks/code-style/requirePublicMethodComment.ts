import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard'

import { collectChineseTextFiles, getCachedSourceFile, lineOf, walk } from './_shared'

const CjkTextPattern = /[\u3400-\u9FFF]/

/**
 * 每个 public 类方法（无 private/protected 修饰、非 # 私有）声明上方必须有中文注释，
 * 让"被外界调用的接口"的语义至少在源头有一处说明。
 */
const requirePublicMethodComment = defineCheck({
  id: 'velaros/code-style/require-public-method-comment',
  title: 'Require Chinese doc-comments on public class methods',
  description: '供外界调用的 public 方法上方必须写中文注释说明作用。',
  verifies: ['遍历 ClassDeclaration 的 MethodDeclaration，识别 public 方法并要求中文 leading comment。'],
  tags: ['code-style', 'documentation'],
  defaultSeverity: 'warning',
  run({ context, report }) {
    const section = report.section('Public method documentation')
    for (const info of collectChineseTextFiles(context)) {
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        if (!isPublicMethod(node)) return
        const classNode = node.parent
        if (!ts.isClassDeclaration(classNode)) return
        if (!isDocumentedSurfaceClass(classNode)) return
        const comment = leadingCommentText(sourceFile, node)
        if (comment && CjkTextPattern.test(comment)) return
        const className = classNode.name?.text ?? '<anonymous-class>'
        const methodName = readMemberName(sourceFile, node) ?? '<anonymous>'
        const reason = comment ? '上方注释没有中文说明' : '缺少上方说明注释'
        const line = lineOf(sourceFile, node)
        section.add({
          ruleId: 'public-method-missing-chinese-doc',
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: ${className}.${methodName} public 方法${reason}。供外界调用的 public 方法上方必须写中文注释说明作用。`,
          fingerprintInput: `${info.relativePath}::${className}::${methodName}::${comment ? 'non-chinese' : 'missing'}`,
        })
      })
    }
  },
})

function isPublicMethod(node: ts.Node): node is ts.MethodDeclaration {
  if (!ts.isMethodDeclaration(node)) return false
  if (!ts.isClassDeclaration(node.parent)) return false
  if (!node.body) return false
  if (ts.isPrivateIdentifier(node.name)) return false
  return !hasPrivateOrProtected(node)
}

function hasPrivateOrProtected(node: ts.MethodDeclaration): boolean {
  return (
    node.modifiers?.some(
      (mod) => mod.kind === ts.SyntaxKind.PrivateKeyword || mod.kind === ts.SyntaxKind.ProtectedKeyword
    ) ?? false
  )
}

function readMemberName(sourceFile: ts.SourceFile, node: ts.MethodDeclaration): string | undefined {
  const name = node.name
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text
  return name.getText(sourceFile)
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

export { requirePublicMethodComment }
