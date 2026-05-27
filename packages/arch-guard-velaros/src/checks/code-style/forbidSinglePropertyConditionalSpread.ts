import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard'
import type { FixContext } from '@velaros/arch-guard/core'

import {
  collectCodeStyleFiles,
  getCachedSourceFile,
  lineOf,
  snippetOf,
  unwrapParensExpression,
  walk,
} from './_shared'
import { VelarosCodeStyleFixPhase } from './fixPhases'

/**
 * 禁止单属性条件对象展开。
 *
 * `...(x ? { x } : {})` 看起来“函数式”，但对单个可选字段可读性很差。
 * 业务对象需要可选字段时统一写 `field: toOptional(value)`，带条件时写
 * `field: optionalWhen(condition, value)`。
 */
const forbidSinglePropertyConditionalSpread = defineCheck({
  id: 'velaros/code-style/forbid-single-property-conditional-spread',
  title: 'Forbid single-property conditional object spread',
  description:
    '单个可选字段不要写成条件对象 spread；使用全局 toOptional(value) 表达 `?? undefined` 语义。',
  verifies: [
    '识别对象字面量中的 `...(cond ? { oneField } : {})`。',
    '可自动修复为 `oneField: optionalWhen(cond, value)`，避免把对象解构规则机械化。',
  ],
  tags: ['code-style', 'object-assembly'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Single-property conditional object spread')
    for (const info of collectCodeStyleFiles(context)) {
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        const match = readSinglePropertyConditionalSpread(node, sourceFile)
        if (!match) return

        const line = lineOf(sourceFile, node)
        section.add({
          ruleId: 'prefer-to-optional-field',
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" 是单属性条件对象展开。请写成 \`${match.replacement}\`，需要整组对象合并时才使用 spread。`,
          fingerprintInput: `${info.relativePath}::${line}::single-property-conditional-spread::${match.propertyName}`,
          fixPhase: VelarosCodeStyleFixPhase.preferToOptionalOverConditionalSpread,
          fixStartOffset: node.getStart(sourceFile),
          applyFix: fixReplaceText(info.relativePath, sourceFile, node, match.replacement),
        })
      })
    }
  },
})

function readSinglePropertyConditionalSpread(
  node: ts.Node,
  sourceFile: ts.SourceFile
): { propertyName: string; replacement: string } | undefined {
  if (!ts.isSpreadAssignment(node)) return undefined
  const expression = unwrapParensExpression(node.expression)
  if (!ts.isConditionalExpression(expression)) return undefined

  const whenTrue = readObjectLiteralShape(expression.whenTrue)
  const whenFalse = readObjectLiteralShape(expression.whenFalse)
  if (whenTrue?.kind === 'single' && whenFalse?.kind === 'empty') {
    return buildReplacement(sourceFile, expression.condition, whenTrue.property, false)
  }
  if (whenFalse?.kind === 'single' && whenTrue?.kind === 'empty') {
    return buildReplacement(sourceFile, expression.condition, whenFalse.property, true)
  }
  return undefined
}

function buildReplacement(
  sourceFile: ts.SourceFile,
  condition: ts.Expression,
  property: ts.ObjectLiteralElementLike,
  invertCondition: boolean
): { propertyName: string; replacement: string } {
  const propertyName = readPropertyName(property, sourceFile)
  const value = readPropertyValue(property, sourceFile)
  const conditionText = condition.getText(sourceFile)
  if (!invertCondition && conditionText === value) {
    return {
      propertyName,
      replacement: `${propertyName}: toOptional(${value})`,
    }
  }
  const optionalExpression = invertCondition
    ? `optionalWhen(!(${conditionText}), ${value})`
    : `optionalWhen(${conditionText}, ${value})`

  return {
    propertyName,
    replacement: `${propertyName}: ${optionalExpression}`,
  }
}

function readObjectLiteralShape(
  expression: ts.Expression
): { kind: 'empty' } | { kind: 'single'; property: ts.ObjectLiteralElementLike } | undefined {
  const unwrapped = unwrapParensExpression(expression)
  if (!ts.isObjectLiteralExpression(unwrapped)) return undefined
  if (unwrapped.properties.length === 0) return { kind: 'empty' }
  if (unwrapped.properties.length !== 1) return undefined

  const property = unwrapped.properties[0]
  if (!property) return undefined
  if (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) {
    return { kind: 'single', property }
  }
  return undefined
}

function readPropertyName(property: ts.ObjectLiteralElementLike, sourceFile: ts.SourceFile): string {
  if (ts.isShorthandPropertyAssignment(property)) return property.name.getText(sourceFile)
  if (ts.isPropertyAssignment(property)) return property.name.getText(sourceFile)
  return 'field'
}

function readPropertyValue(property: ts.ObjectLiteralElementLike, sourceFile: ts.SourceFile): string {
  if (ts.isShorthandPropertyAssignment(property)) return property.name.getText(sourceFile)
  if (ts.isPropertyAssignment(property)) return property.initializer.getText(sourceFile)
  return 'undefined'
}

function fixReplaceText(
  relativePath: string,
  sourceFile: ts.SourceFile,
  node: ts.Node,
  replacement: string
): (ctx: FixContext) => void {
  return (ctx) => {
    const text = ctx.readTextFile(relativePath)
    const start = node.getStart(sourceFile)
    const end = node.getEnd()
    ctx.writeTextFile(relativePath, `${text.slice(0, start)}${replacement}${text.slice(end)}`)
  }
}

export { forbidSinglePropertyConditionalSpread }
