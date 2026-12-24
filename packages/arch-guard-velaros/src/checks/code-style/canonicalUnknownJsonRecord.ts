import ts from 'typescript'

import {
  collectCodeStyleFiles,
  getCachedSourceFile,
  lineOf,
  snippetOf,
  walk,
} from '@velaros-ai/engineering/guard/checks/code-style'
import { type CheckReportSection, defineCheck } from '@velaros-ai/engineering/guard'

const CoreUnknownJsonRecordSpecifier = '@velaros-ai/velaros/core/utils/unknownJsonRecord'

/** 禁止在业务源码里手写与 canonical 模块同名的局部克隆。 */
const ForbiddenDuplicateHelperNames = new Set([
  'asRecord',
  'readBoolean',
  'readNumber',
  'readString',
])

/**
 * 强制直接使用 `@velaros-ai/velaros/core/utils/unknownJsonRecord` 解析 `unknown`/JSON，
 * 禁止散落 record/字段读取副本，也禁止经 renderer 根级总桶间接引用。
 */
const canonicalUnknownJsonRecord = defineCheck({
  id: 'velaros/code-style/canonical-unknown-json-record',
  title: 'Canonical unknown JSON record helpers',
  description:
    'JSON payload 收窄与字段读取必须直接使用 @velaros-ai/velaros/core/utils/unknownJsonRecord，避免 renderer 根级总桶扩大启动依赖图。',
  verifies: [
    '禁止声明 canonical record/字段读取器的同名函数、方法与 const 箭头克隆。',
    'renderer 直接从 @velaros-ai/velaros/core/utils/unknownJsonRecord 取用字段读取器，不经根级 @utils 总桶。',
  ],
  tags: ['code-style', 'json', 'architecture'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Canonical unknown JSON record')
    for (const info of collectCodeStyleFiles(context)) {
      const sourceFile = getCachedSourceFile(context, info)

      walk(sourceFile, (node) =>
        reportForbiddenDuplicateDeclarations(section, info.relativePath, sourceFile, node)
      )

      reportRetiredCoreImports(section, info.relativePath, sourceFile)
    }
  },
})

function reportForbiddenDuplicateDeclarations(
  section: CheckReportSection,
  relativePath: string,
  sourceFile: ts.SourceFile,
  node: ts.Node
): void {
  const name = readForbiddenBoundName(node)
  if (!name) return

  const line = lineOf(sourceFile, node)
  section.add({
    ruleId: 'duplicate-unknown-json-helper',
    file: relativePath,
    line,
    message: `${relativePath}:${line}: local "${name}" duplicates @velaros-ai/velaros/core/utils/unknownJsonRecord — import the canonical helper instead (${snippetOf(sourceFile, node)}).`,
    fingerprintInput: `${relativePath}::${line}::${name}`,
    suggestion: `Delete this helper and use \`${name}\` from \`@velaros-ai/velaros/core/utils/unknownJsonRecord\`.`,
  })
}

/** 只诊断正式 Core 入口的退役导出；私有同名函数不属于这个合同。 */
function reportRetiredCoreImports(
  section: CheckReportSection,
  relativePath: string,
  sourceFile: ts.SourceFile
): void {
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue
    if (statement.moduleSpecifier.text !== CoreUnknownJsonRecordSpecifier) continue
    const bindings = statement.importClause?.namedBindings
    if (!bindings || !ts.isNamedImports(bindings)) continue
    for (const binding of bindings.elements) {
      if ((binding.propertyName ?? binding.name).text !== 'readRecord') continue
      const line = lineOf(sourceFile, binding)
      section.add({
        ruleId: 'retired-core-read-record',
        file: relativePath,
        line,
        message: `${relativePath}:${line}: Core 的 readRecord 别名已退役，请直接导入 asRecord。`,
        fingerprintInput: `${relativePath}::${line}::retired-core-read-record`,
        suggestion: `Use asRecord from ${CoreUnknownJsonRecordSpecifier}.`,
      })
    }
  }
}

function readForbiddenBoundName(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node) && node.name && ts.isIdentifier(node.name))
    return ForbiddenDuplicateHelperNames.has(node.name.text) ? node.name.text : undefined

  if (ts.isMethodDeclaration(node) && node.name && ts.isIdentifier(node.name))
    return ForbiddenDuplicateHelperNames.has(node.name.text) ? node.name.text : undefined

  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
    if (!ForbiddenDuplicateHelperNames.has(node.name.text)) return undefined
    if (
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    )
      return node.name.text
  }

  return undefined
}

export { canonicalUnknownJsonRecord }
