import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard'

import { collectCodeStyleFiles, getCachedSourceFile, lineOf, snippetOf, walk } from './_shared'

const ContractTypeNames = new Set(['Nullish', 'LooseOptional', 'LooseOption'])

/**
 * 类型层禁止手写 `T | null` / `T | undefined`；对外契约用 `LooseOptional<T>`，
 * 字段允许不存在则用 `?`。这样 absence 语义和类型 brand 是一致的。
 *
 * 范围：所有 TS 文件中的 union type node。
 * 例外：定义 `LooseOptional` / `Nullish` / `LooseOption` 本身的位置。
 */
const preferLooseOptional = defineCheck({
  id: 'velaros/code-style/prefer-loose-optional',
  title: 'Prefer LooseOptional over inline nullable unions',
  description: '对外契约不要手写 `T | null` / `T | undefined`；用 LooseOptional<T> 或 `?` 表达。',
  verifies: ['在每个 UnionTypeNode 中检测是否同时含 null/undefined 与值类型；豁免 LooseOptional/Nullish 的定义本身。'],
  tags: ['code-style', 'type-safety'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Loose optional type unions')
    for (const info of collectCodeStyleFiles(context, { runtimeOnly: false })) {
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        if (!ts.isUnionTypeNode(node)) return
        if (isDefiningContractType(node)) return
        const parts = flattenUnionParts(node)
        const hasNullish = parts.some(isNullishTypePart)
        const hasValue = parts.some((part) => !isNullishTypePart(part))
        if (!hasNullish || !hasValue) return
        const line = lineOf(sourceFile, node)
        section.add({
          ruleId: 'inline-nullable-union',
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" hand-writes a nullish type union. Use "LooseOptional<T>" for nullable contracts, or "?" when the field can be omitted.`,
          fingerprintInput: `${info.relativePath}::${line}::nullable-union`,
        })
      })
    }
  },
})

function isDefiningContractType(node: ts.UnionTypeNode): boolean {
  const parent = node.parent
  return ts.isTypeAliasDeclaration(parent) && ContractTypeNames.has(parent.name.text)
}

function unwrapTypeNode(node: ts.TypeNode): ts.TypeNode {
  let current: ts.TypeNode = node
  while (ts.isParenthesizedTypeNode(current)) current = current.type
  return current
}

function flattenUnionParts(node: ts.UnionTypeNode): ts.TypeNode[] {
  const result: ts.TypeNode[] = []
  for (const part of node.types) {
    const unwrapped = unwrapTypeNode(part)
    if (ts.isUnionTypeNode(unwrapped)) result.push(...flattenUnionParts(unwrapped))
    else result.push(unwrapped)
  }
  return result
}

function isNullishTypePart(node: ts.TypeNode): boolean {
  const unwrapped = unwrapTypeNode(node)
  if (unwrapped.kind === ts.SyntaxKind.NullKeyword) return true
  if (unwrapped.kind === ts.SyntaxKind.UndefinedKeyword) return true
  if (ts.isLiteralTypeNode(unwrapped) && unwrapped.literal.kind === ts.SyntaxKind.NullKeyword) return true
  if (ts.isTypeReferenceNode(unwrapped) && unwrapped.typeName.getText() === 'Nullish') return true
  return false
}

export { preferLooseOptional }
