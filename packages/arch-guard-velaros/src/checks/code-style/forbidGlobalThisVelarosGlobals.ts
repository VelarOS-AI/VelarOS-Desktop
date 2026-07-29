import { defineCheck } from '@velaros-ai/arch-guard'
import type { FixContext } from '@velaros-ai/arch-guard/plugin'
import ts from 'typescript'

import { collectCodeStyleFiles, getCachedSourceFile, lineOf, snippetOf, walk } from './_shared'
import { VelarosCodeStyleFixPhase } from './fixPhases'

/**
 * {@link packages/core/src/extensions.ts} 已把 **Log / toNullable / mapDefined / isString / …** 挂到 **全局**；
 * 业务代码应直写 **`Log.tag(...)`**、**`isString(x)`**，禁止 **`globalThis.Log`** 等（与 **browser `globalThis.window`** 等宿主规范区分）。**`TypeGuards` 不挂全局**，需命名空间时请 import `typeGuards`。
 *
 * 豁免：**`packages/core/src/extensions.ts`**（唯一装配点）。
 */

const ExtensionsAssignedGlobalNames = new Set([
  'AppError',
  'Log',
  'toNullable',
  'toOptional',
  'optionalWhen',
  'optionalWhenLazy',
  'mapDefined',
  'isNull',
  'isNotNull',
  'isUndefined',
  'isNotUndefined',
  'isPresent',
  'isBoolean',
  'isTrue',
  'isFalse',
  'isString',
  'isNonBlankString',
  'trimmedStringOrEmpty',
  'isNumber',
  'isPositiveNumber',
  'numberOrNull',
  'isFiniteNumber',
  'isFunction',
  'isBigInt',
  'isSymbol',
  'isObject',
  'isRecord',
  'isPlainObject',
  'isArray',
  'isNonEmptyArray',
])

const forbidGlobalThisVelarosGlobals = defineCheck({
  id: 'velaros/code-style/forbid-global-this-velaros-globals',
  title: 'Forbid globalThis prefix for VelarOS extension globals',
  description:
    '业务代码禁止 `globalThis.Log` / `globalThis.isString` 等；extensions 已注入全局，直写 `Log` / `isString`。`TypeGuards` 不挂全局，需命名空间时请 import。',
  verifies: [
    '识别 `globalThis.<name>` 且 name 为 extensions 挂载的全局符号。',
    '`arch-guard run --fix` 删去 `globalThis.` 前缀。',
  ],
  tags: ['code-style', 'type-guards'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('No globalThis for Velaros globals')
    for (const info of collectCodeStyleFiles(context)) {
      if (info.relativePath === 'packages/core/src/extensions.ts') continue

      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        if (!ts.isPropertyAccessExpression(node)) return
        const base = unwrapExpression(node.expression)
        if (!ts.isIdentifier(base) || base.text !== 'globalThis') return
        const name = node.name
        if (!ts.isIdentifier(name) || !ExtensionsAssignedGlobalNames.has(name.text)) return

        const line = lineOf(sourceFile, node)
        const bare = name.text
        section.add({
          ruleId: 'no-global-this-velaros-global',
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" — VelarOS 全局已注入，请用 \`${bare}\` 而非 \`globalThis.${bare}\`（可 arch-guard run --fix）。`,
          fingerprintInput: `${info.relativePath}::${line}::no-global-this::${bare}`,
          fixPhase: VelarosCodeStyleFixPhase.preferBareVelarosGlobals,
          fixStartOffset: node.getStart(sourceFile),
          applyFix: fixReplaceGlobalThisPrefix(info.relativePath, sourceFile, node, bare),
        })
      })
    }
  },
})

function unwrapExpression(expr: ts.Expression): ts.Expression {
  let e = expr
  while (ts.isParenthesizedExpression(e)) {
    e = e.expression
  }
  return e
}

function fixReplaceGlobalThisPrefix(
  relativePath: string,
  sourceFile: ts.SourceFile,
  node: ts.PropertyAccessExpression,
  bareName: string
): (ctx: FixContext) => void {
  return (ctx) => {
    const text = ctx.readTextFile(relativePath)
    const start = node.getStart(sourceFile)
    const end = node.getEnd()
    ctx.writeTextFile(relativePath, `${text.slice(0, start)}${bareName}${text.slice(end)}`)
  }
}

export { forbidGlobalThisVelarosGlobals }
