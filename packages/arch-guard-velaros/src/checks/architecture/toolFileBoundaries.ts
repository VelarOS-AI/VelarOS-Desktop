import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard/core'
import { getLineNumber, parseSourceFile, toRelativePosix } from '@velaros/arch-guard/utils'

import { collectSourceFilesForCheck } from '../generic/_helpers'

const ToolFileSuffix = '.tool.ts'

const toolFileBoundaries = defineCheck({
  id: 'velaros/tool-file-boundaries',
  title: 'Tool File Boundaries',
  description:
    '工具定义文件必须使用 .tool.ts 保留后缀，并保持文件内部只承载工具定义和聚合导出。',
  verifies: [
    '声明 VelaTool 的源码文件是否都以 .tool.ts 结尾。',
    '.tool.ts 是否只用于工具定义文件。',
    '.tool.ts 顶层是否只包含 VelaTool const、一个聚合对象和末尾聚合导出。',
  ],
  tags: ['velaros', 'tools', 'architecture'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const files = collectSourceFilesForCheck(context, {
      roots: ['src', 'packages'],
      extensions: ['.ts'],
    })
    const section = report.section('Tool file boundaries')

    for (const file of files) {
      const relativePath = toRelativePosix(context.rootDir, file)
      const source = context.cache.readSource(file)
      const sourceFile = parseSourceFile(file, source)
      const analysis = analyzeToolFile(sourceFile, source)
      const isToolFileName = relativePath.endsWith(ToolFileSuffix)

      if (analysis.hasToolDefinition && !isToolFileName) {
        section.add({
          ruleId: 'tool-definition-suffix',
          file: relativePath,
          message: `${relativePath}: 声明 VelaTool 的工具定义文件必须以 .tool.ts 结尾。`,
        })
      }

      if (!isToolFileName) continue

      if (hasRedundantToolFileSuffix(relativePath)) {
        section.add({
          ruleId: 'tool-file-name',
          file: relativePath,
          message: `${relativePath}: 工具定义文件名不要使用 Tool 或 Tools 作为 .tool.ts 前的重复后缀。`,
        })
      }

      if (!analysis.hasToolDefinition) {
        section.add({
          ruleId: 'reserved-tool-suffix',
          file: relativePath,
          message: `${relativePath}: .tool.ts 是项目保留后缀，只保留给工具定义文件。`,
        })
      }

      for (const violation of analysis.boundaryViolations) {
        section.add({
          ruleId: 'tool-file-shape',
          file: relativePath,
          line: violation.line,
          message: `${relativePath}:${violation.line}: ${violation.message}`,
        })
      }
    }
  },
})

interface ToolFileAnalysis {
  hasToolDefinition: boolean
  boundaryViolations: Array<{ line: number; message: string }>
}

function analyzeToolFile(sourceFile: ts.SourceFile, source: string): ToolFileAnalysis {
  const topLevelStatements = sourceFile.statements.filter((statement) => !isEmptyStatement(statement))
  const toolConstNames = new Set<string>()
  const aggregateConstNames = new Set<string>()
  const boundaryViolations: Array<{ line: number; message: string }> = []

  for (const statement of topLevelStatements) {
    if (!ts.isVariableStatement(statement)) continue

    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) continue
      if (isVelaToolDeclaration(declaration, sourceFile)) {
        toolConstNames.add(declaration.name.text)
      }
    }
  }

  for (const statement of topLevelStatements) {
    if (isAllowedImport(statement)) continue

    if (ts.isVariableStatement(statement)) {
      const declarations = statement.declarationList.declarations
      const allToolConsts = declarations.every((declaration) =>
        isVelaToolDeclaration(declaration, sourceFile)
      )
      if (allToolConsts) continue

      const allAggregateConsts = declarations.every((declaration) =>
        isAggregateToolMapDeclaration(declaration, toolConstNames)
      )
      if (allAggregateConsts) {
        for (const declaration of declarations) {
          if (ts.isIdentifier(declaration.name)) {
            aggregateConstNames.add(declaration.name.text)
          }
        }
        continue
      }

      boundaryViolations.push({
        line: getLineNumber(sourceFile, statement.getStart(sourceFile)),
        message: '工具定义文件只允许声明 VelaTool const 和一个整体聚合对象。',
      })
      continue
    }

    if (isAllowedAggregateExport(statement, aggregateConstNames)) continue

    boundaryViolations.push({
      line: getLineNumber(sourceFile, statement.getStart(sourceFile)),
      message: forbiddenTopLevelStatementMessage(statement),
    })
  }

  const hasToolDefinition =
    toolConstNames.size > 0 || hasFunctionReturningVelaTool(sourceFile) || hasVelaToolSatisfies(source)

  const lastMeaningfulStatement = topLevelStatements.at(-1)
  if (toolConstNames.size > 0 && !isAllowedAggregateExport(lastMeaningfulStatement, aggregateConstNames)) {
    boundaryViolations.push({
      line: lastMeaningfulStatement
        ? getLineNumber(sourceFile, lastMeaningfulStatement.getStart(sourceFile))
        : 1,
      message: '工具定义文件末尾必须使用一个整体聚合导出。',
    })
  }

  return {
    hasToolDefinition,
    boundaryViolations,
  }
}

function isEmptyStatement(statement: ts.Statement): boolean {
  return ts.isEmptyStatement(statement)
}

function isAllowedImport(statement: ts.Statement): boolean {
  return ts.isImportDeclaration(statement) || ts.isImportEqualsDeclaration(statement)
}

function hasRedundantToolFileSuffix(relativePath: string): boolean {
  return /Tools?\.tool\.ts$/.test(relativePath)
}

function isVelaToolDeclaration(
  declaration: ts.VariableDeclaration,
  sourceFile: ts.SourceFile
): boolean {
  return (
    (!!declaration.type && /\bVelaTool\b/.test(declaration.type.getText(sourceFile))) ||
    (!!declaration.initializer && isVelaToolSatisfiesExpression(declaration.initializer, sourceFile))
  )
}

function isVelaToolSatisfiesExpression(
  expression: ts.Expression,
  sourceFile: ts.SourceFile
): boolean {
  return ts.isSatisfiesExpression(expression) && /\bVelaTool\b/.test(expression.type.getText(sourceFile))
}

function hasFunctionReturningVelaTool(sourceFile: ts.SourceFile): boolean {
  return sourceFile.statements.some(
    (statement) =>
      ts.isFunctionDeclaration(statement) &&
      !!statement.type &&
      /\bVelaTool\b/.test(statement.type.getText(sourceFile))
  )
}

function hasVelaToolSatisfies(source: string): boolean {
  return /\bsatisfies\s+VelaTool\b/.test(source)
}

function isAggregateToolMapDeclaration(
  declaration: ts.VariableDeclaration,
  toolConstNames: ReadonlySet<string>
): boolean {
  if (!ts.isIdentifier(declaration.name) || !declaration.initializer) return false
  if (!ts.isObjectLiteralExpression(declaration.initializer)) return false
  if (declaration.initializer.properties.length === 0) return false

  return declaration.initializer.properties.every((property) => {
    if (ts.isShorthandPropertyAssignment(property)) {
      return toolConstNames.has(property.name.text)
    }
    if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.initializer)) {
      return toolConstNames.has(property.initializer.text)
    }
    return false
  })
}

function isAllowedAggregateExport(
  statement: ts.Statement | undefined,
  aggregateConstNames: ReadonlySet<string>
): boolean {
  if (!statement || !ts.isExportDeclaration(statement)) return false
  if (!statement.exportClause || !ts.isNamedExports(statement.exportClause)) return false
  if (statement.moduleSpecifier) return false

  const exportedNames = statement.exportClause.elements.map((element) => element.name.text)
  return exportedNames.length === 1 && aggregateConstNames.has(exportedNames[0]!)
}

function forbiddenTopLevelStatementMessage(statement: ts.Statement): string {
  if (ts.isFunctionDeclaration(statement)) {
    return '工具定义文件禁止声明 function；请把实现细节移到相邻普通模块。'
  }
  if (ts.isClassDeclaration(statement)) {
    return '工具定义文件禁止声明 class；请把实现细节移到相邻普通模块。'
  }
  if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
    return '工具定义文件禁止堆放类型定义；请内联到 VelaTool 泛型或移到相邻普通模块。'
  }
  if (ts.isExportAssignment(statement) || ts.isExportDeclaration(statement)) {
    return '工具定义文件只允许在末尾导出一个整体聚合对象。'
  }
  return '工具定义文件禁止放置工具定义以外的顶层实现。'
}

export { toolFileBoundaries }
