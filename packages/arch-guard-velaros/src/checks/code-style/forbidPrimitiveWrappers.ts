import ts from 'typescript'

import {
  collectCodeStyleFiles,
  getCachedSourceFile,
  lineOf,
  snippetOf,
  walk,
} from '@velaros-ai/engineering/guard/checks/code-style'
import { defineCheck } from '@velaros-ai/engineering/guard'
import { planNamedImportInSource } from '@velaros-ai/engineering/guard/plugin'

/** 基本类型包装对象有独立身份与真值；显式转换的拼写交给实际值合同。 */
const forbidPrimitiveWrappers = defineCheck({
  id: 'velaros/code-style/forbid-primitive-wrappers',
  title: 'Forbid primitive wrapper instances',
  description: '禁止 new Boolean/Number/String 包装实例，保留真实的基本类型转换语义。',
  verifies: ['识别 new Boolean/Number/String；不改写 Number(value)、Boolean(value) 或一元转换。'],
  tags: ['code-style', 'coercion'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Primitive wrapper instances')
    for (const info of collectCodeStyleFiles(context)) {
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        const message = describePrimitiveWrapper(node, sourceFile)
        if (!message) return
        const line = lineOf(sourceFile, node)
        section.add({
          ruleId: message.ruleId,
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: ${message.text}`,
          fingerprintInput: `${info.relativePath}::${line}::${message.ruleId}`,
        })
      })
    }
  },
})

interface PrimitiveWrapperViolation {
  ruleId: string
  text: string
}

function describePrimitiveWrapper(
  node: ts.Node,
  sourceFile: ts.SourceFile
): PrimitiveWrapperViolation | undefined {
  if (
    ts.isNewExpression(node) &&
    ts.isIdentifier(node.expression) &&
    ['Boolean', 'Number', 'String'].includes(node.expression.text) &&
    planNamedImportInSource(
      sourceFile.fileName,
      sourceFile.text,
      '',
      node.expression.text,
      node.getStart(sourceFile)
    ).kind === 'insert'
  )
    return {
      ruleId: 'primitive-wrapper',
      text: `"${snippetOf(sourceFile, node)}" constructs a primitive wrapper. Use a primitive value or conversion instead.`,
    }
  return undefined
}

export { forbidPrimitiveWrappers }
