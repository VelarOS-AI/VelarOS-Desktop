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
    '声明 VelaTool 或 AgentToolSpec 的源码文件是否都以 .tool.ts 结尾。',
    '.tool.ts 是否只用于工具定义文件。',
    '.tool.ts 顶层是否只包含工具 const、schema const、一个聚合对象或数组、对聚合做一次整体变换后的派生 const，以及末尾聚合导出。',
    'AgentToolSpec .tool.ts 描述文本是否避免硬编码 workspace 工具名。',
    '复杂多操作入口是否使用 discriminatedUnion 聚合单独 schema，并为每个操作与字段补充说明。',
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
          message: `${relativePath}: 声明工具定义的文件必须以 .tool.ts 结尾。`,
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
      const allSchemaConsts = declarations.every((declaration) =>
        isSchemaStructureDeclaration(declaration, sourceFile)
      )
      if (allSchemaConsts) continue

      const allAggregateConsts = declarations.every((declaration) =>
        isAggregateToolMapDeclaration(declaration, toolConstNames) ||
        isAgentToolSpecArrayDeclaration(declaration, sourceFile)
      )
      if (allAggregateConsts) {
        for (const declaration of declarations) {
          if (ts.isIdentifier(declaration.name)) {
            aggregateConstNames.add(declaration.name.text)
          }
        }
        continue
      }

      const allDerivedAggregateConsts = declarations.every((declaration) =>
        isDerivedAggregateDeclaration(declaration, aggregateConstNames)
      )
      if (allDerivedAggregateConsts) {
        for (const declaration of declarations) {
          if (ts.isIdentifier(declaration.name)) {
            aggregateConstNames.add(declaration.name.text)
          }
        }
        continue
      }

      const allToolConsts = declarations.every((declaration) =>
        isVelaToolDeclaration(declaration, sourceFile)
      )
      if (allToolConsts) continue

      boundaryViolations.push({
        line: getLineNumber(sourceFile, statement.getStart(sourceFile)),
        message: '工具定义文件只允许声明工具 const、schema const 和一个整体聚合对象或数组。',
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
    toolConstNames.size > 0 ||
    hasAgentToolSpecArray(sourceFile) ||
    hasVelaToolSatisfies(source)

  boundaryViolations.push(...findComplexDiscriminatedUnionSchemaViolations(sourceFile))
  boundaryViolations.push(...findStaticDiscriminatedTypeDescriptionViolations(sourceFile))
  boundaryViolations.push(...findOpaqueMultiOperationSchemaViolations(sourceFile))
  if (hasAgentToolSpecArray(sourceFile)) {
    boundaryViolations.push(...findWorkspaceToolNameDescriptionViolations(sourceFile))
  }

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
    (!!declaration.type && /\b(?:VelaTool|AgentToolSpec)\b/.test(declaration.type.getText(sourceFile))) ||
    (!!declaration.initializer &&
      (isToolSatisfiesExpression(declaration.initializer, sourceFile) ||
        isToolFactoryCallExpression(declaration.initializer)))
  )
}

function isToolSatisfiesExpression(
  expression: ts.Expression,
  sourceFile: ts.SourceFile
): boolean {
  return ts.isSatisfiesExpression(expression) && /\b(?:VelaTool|AgentToolSpec)\b/.test(expression.type.getText(sourceFile))
}

function hasVelaToolSatisfies(source: string): boolean {
  return /\bsatisfies\s+(?:VelaTool|AgentToolSpec)\b/.test(source)
}

function isToolFactoryCallExpression(expression: ts.Expression): boolean {
  const call = unwrapToolFactoryCall(expression)
  if (!call) return false
  return ts.isIdentifier(call.expression) && /^define[A-Z]\w*Tool$/.test(call.expression.text)
}

function unwrapToolFactoryCall(expression: ts.Expression): ts.CallExpression | null {
  if (ts.isCallExpression(expression)) return expression
  if (ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) return unwrapToolFactoryCall(expression.expression)
  return null
}

function isAggregateToolMapDeclaration(
  declaration: ts.VariableDeclaration,
  toolConstNames: ReadonlySet<string>
): boolean {
  if (!ts.isIdentifier(declaration.name) || !declaration.initializer) return false
  if (!ts.isObjectLiteralExpression(declaration.initializer)) return false
  if (declaration.initializer.properties.length === 0) return false

  return declaration.initializer.properties.every((property) => {
    if (ts.isShorthandPropertyAssignment(property)) return toolConstNames.has(property.name.text)
    if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.initializer)) return toolConstNames.has(property.initializer.text)
    return false
  })
}

/**
 * 末尾对已聚合的工具对象/数组做一次整体变换后再导出，例如统一描述详细程度
 * （applyWorkspaceToolDescriptionDetail(rawAggregate, detail)）。要求初始化器是
 * 函数调用，且至少有一个实参引用了此前已登记的聚合 const，避免成为放任意逻辑的口子。
 */
function isDerivedAggregateDeclaration(
  declaration: ts.VariableDeclaration,
  aggregateConstNames: ReadonlySet<string>
): boolean {
  if (!ts.isIdentifier(declaration.name) || !declaration.initializer) return false
  if (!ts.isCallExpression(declaration.initializer)) return false
  return declaration.initializer.arguments.some(
    (argument) => ts.isIdentifier(argument) && aggregateConstNames.has(argument.text)
  )
}

function isSchemaStructureDeclaration(
  declaration: ts.VariableDeclaration,
  sourceFile: ts.SourceFile
): boolean {
  if (!ts.isIdentifier(declaration.name) || !declaration.initializer) return false
  if (!declaration.name.text.endsWith('Schema')) return false
  return /\bz\./.test(declaration.initializer.getText(sourceFile))
}

function findComplexDiscriminatedUnionSchemaViolations(sourceFile: ts.SourceFile): Array<{ line: number; message: string }> {
  const declarations = collectSchemaDeclarations(sourceFile)
  const violations: Array<{ line: number; message: string }> = []
  const checkedUnionStarts = new Set<number>()

  const checkUnionCall = (unionCall: ts.CallExpression) => {
    const start = unionCall.getStart(sourceFile)
    if (checkedUnionStarts.has(start)) return
    checkedUnionStarts.add(start)
    const discriminator = discriminatedUnionKey(unionCall)
    if (!discriminator) return
    const branchElements = discriminatedUnionBranchElements(unionCall)
    if (branchElements.length < 5) return
    validateComplexDiscriminatedUnionBranches(sourceFile, declarations, unionCall, discriminator, branchElements, violations)
  }

  for (const [name, declaration] of declarations) {
    const initializer = declaration.initializer
    if (!initializer) continue

    if (/TypeSchema$/.test(name) && enumValueCount(initializer) >= 5) {
      violations.push({
        line: getLineNumber(sourceFile, declaration.getStart(sourceFile)),
        message:
          '复杂 type 入口不能只用 z.enum 加文案堆说明；请为每个分支建单独 schema，并用 z.discriminatedUnion("type", [...]) 聚合。',
      })
      continue
    }

    const unionCall = getZodCall(initializer, 'discriminatedUnion')
    if (unionCall) checkUnionCall(unionCall)
  }

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const unionCall = getZodCall(node, 'discriminatedUnion')
      if (unionCall) checkUnionCall(unionCall)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)

  return violations
}

function validateComplexDiscriminatedUnionBranches(
  sourceFile: ts.SourceFile,
  declarations: ReadonlyMap<string, ts.VariableDeclaration>,
  unionCall: ts.CallExpression,
  discriminator: string,
  branchElements: readonly ts.Expression[],
  violations: Array<{ line: number; message: string }>
): void {
  const seenTypes = new Set<string>()

  for (const element of branchElements) {
    if (!ts.isIdentifier(element)) {
      violations.push({
        line: getLineNumber(sourceFile, element.getStart(sourceFile)),
        message:
          `复杂 ${discriminator} discriminatedUnion 的每个分支必须引用单独 schema const，不能内联对象。`,
      })
      continue
    }

    const branchDeclaration = declarations.get(element.text)
    if (!branchDeclaration?.initializer) {
      violations.push({
        line: getLineNumber(sourceFile, element.getStart(sourceFile)),
        message: `复杂 ${discriminator} 分支 ${element.text} 必须在当前 .tool.ts 中声明为 schema const。`,
      })
      continue
    }

    const branchInitializer = branchDeclaration.initializer
    const objectCall = getObjectSchemaCall(branchInitializer)
    const objectArg = objectCall?.arguments[0]
    if (!objectCall || !objectArg || !ts.isObjectLiteralExpression(objectArg)) {
      violations.push({
        line: getLineNumber(sourceFile, branchDeclaration.getStart(sourceFile)),
        message: `${element.text} 必须使用 z.object、z.strictObject 或 z.looseObject 定义具体分支结构。`,
      })
      continue
    }

    if (!hasDescribeCall(branchInitializer)) {
      violations.push({
        line: getLineNumber(sourceFile, branchDeclaration.getStart(sourceFile)),
        message: `${element.text} 必须对整个分支结构调用 .describe(...) 说明用途。`,
      })
    }

    const typeValue = discriminatedLiteralValue(objectArg, discriminator)
    if (!typeValue) {
      violations.push({
        line: getLineNumber(sourceFile, branchDeclaration.getStart(sourceFile)),
        message: `${element.text} 必须包含 ${discriminator}: z.literal(...) 作为 discriminatedUnion 分支。`,
      })
    } else if (seenTypes.has(typeValue)) {
      violations.push({
        line: getLineNumber(sourceFile, branchDeclaration.getStart(sourceFile)),
        message: `discriminatedUnion ${discriminator} "${typeValue}" 出现重复分支。`,
      })
    } else {
      seenTypes.add(typeValue)
    }

    for (const property of objectArg.properties) {
      if (!ts.isPropertyAssignment(property)) continue
      if (!schemaPropertyHasDescription(property.initializer, declarations)) {
        violations.push({
          line: getLineNumber(sourceFile, property.getStart(sourceFile)),
          message: `${element.text}.${propertyNameText(property.name) ?? '<unknown>'} 必须补充 .describe(...)，复杂 ${discriminator} 分支字段不能缺说明。`,
        })
      }
    }
  }

  if (seenTypes.size !== branchElements.length) {
    violations.push({
      line: getLineNumber(sourceFile, unionCall.getStart(sourceFile)),
      message: `复杂 ${discriminator} discriminatedUnion 的每个分支都必须有唯一 ${discriminator} literal。`,
    })
  }
}

function collectSchemaDeclarations(sourceFile: ts.SourceFile): Map<string, ts.VariableDeclaration> {
  const declarations = new Map<string, ts.VariableDeclaration>()
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) continue
      if (!declaration.name.text.endsWith('Schema')) continue
      declarations.set(declaration.name.text, declaration)
    }
  }
  return declarations
}

function findWorkspaceToolNameDescriptionViolations(sourceFile: ts.SourceFile): Array<{ line: number; message: string }> {
  const violations: Array<{ line: number; message: string }> = []
  const staticToolNamePattern =
    /\bvelaros_workspace_[a-z_]+\b|\bws_(?:status|read|file_stat|search|list_files|symbols|resolve_target|build_evidence|diff|prepare_edit|amend_edit|edit|commit_edit|apply_edit|validate|rollback|run_batch|run_command)\b|\b(?:list_files|file_stat|resolve_target|build_evidence|prepare_edit|amend_edit|commit_edit|apply_edit|run_batch)\b/

  const checkDescriptionNode = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) && staticToolNamePattern.test(node.text)) {
      violations.push({
        line: getLineNumber(sourceFile, node.getStart(sourceFile)),
        message:
          '工具描述中不要写 workspace 工具名；描述只说明当前工具输入和行为，工具名由 name 字段承载。',
      })
      return
    }
    ts.forEachChild(node, checkDescriptionNode)
  }

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && isDescriptionBuilderCall(node)) {
      for (const argument of node.arguments) checkDescriptionNode(argument)
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)

  return violations
}

function findOpaqueMultiOperationSchemaViolations(sourceFile: ts.SourceFile): Array<{ line: number; message: string }> {
  const violations: Array<{ line: number; message: string }> = []
  for (const [name, declaration] of collectSchemaDeclarations(sourceFile)) {
    if (!/OperationsSchema$/.test(name)) continue
    const initializer = declaration.initializer
    if (!initializer) continue
    if (!isOpaqueRecordArraySchema(initializer)) continue
    violations.push({
      line: getLineNumber(sourceFile, declaration.getStart(sourceFile)),
      message:
        `${name} 不能用 z.record/z.unknown 代替多操作入口结构；请复用包含 discriminatedUnion 的 intent schema，让每个操作分支和字段都出现在最终 schema 中。`,
    })
  }
  return violations
}

function isOpaqueRecordArraySchema(expression: ts.Expression): boolean {
  const arrayCall = getZodCall(expression, 'array')
  const item = arrayCall?.arguments[0]
  if (!item || !ts.isCallExpression(item)) return false
  const recordCall = getZodCall(item, 'record')
  if (!recordCall) return false
  return recordCall.arguments.some((argument) => {
    const unknownCall = ts.isCallExpression(argument) ? getZodCall(argument, 'unknown') : undefined
    return !!unknownCall
  })
}

function isDescriptionBuilderCall(call: ts.CallExpression): boolean {
  return (
    ts.isIdentifier(call.expression) &&
    (call.expression.text === 'parameterDescription' || call.expression.text === 'toolDescription')
  )
}

function findStaticDiscriminatedTypeDescriptionViolations(sourceFile: ts.SourceFile): Array<{ line: number; message: string }> {
  const staticTypeValues = collectComplexDiscriminatedUnionTypeValues(sourceFile)
  if (staticTypeValues.length === 0) return []

  const violations: Array<{ line: number; message: string }> = []

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && isParameterDescriptionCall(node)) {
      for (const literal of stringLiteralsInside(node)) {
        const matchedType = staticTypeValues.find((typeValue) => literal.text.includes(typeValue))
        if (!matchedType) continue
        violations.push({
          line: getLineNumber(sourceFile, literal.getStart(sourceFile)),
          message:
            `schema 描述里不要复述静态 type 值 "${matchedType}"；type 字段已经承载机器值，说明文字请改成人类语义。`,
        })
      }
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)

  return violations
}

function collectComplexDiscriminatedUnionTypeValues(sourceFile: ts.SourceFile): string[] {
  const declarations = collectSchemaDeclarations(sourceFile)
  const unionStarts = new Set<number>()
  const typeValues = new Set<string>()

  const collectFromUnionCall = (unionCall: ts.CallExpression) => {
    const start = unionCall.getStart(sourceFile)
    if (unionStarts.has(start)) return
    unionStarts.add(start)
    const discriminator = discriminatedUnionKey(unionCall)
    if (!discriminator) return
    const branchElements = discriminatedUnionBranchElements(unionCall)
    if (branchElements.length < 5) return

    for (const element of branchElements) {
      if (!ts.isIdentifier(element)) continue
      const declaration = declarations.get(element.text)
      const objectArg = declaration?.initializer && getObjectSchemaCall(declaration.initializer)?.arguments[0]
      if (!objectArg || !ts.isObjectLiteralExpression(objectArg)) continue
      const typeValue = discriminatedLiteralValue(objectArg, discriminator)
      if (typeValue && (typeValue.includes('_') || typeValue === 'custom')) typeValues.add(typeValue)
    }
  }

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const unionCall = getZodCall(node, 'discriminatedUnion')
      if (unionCall) collectFromUnionCall(unionCall)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)

  return [...typeValues]
}

function isParameterDescriptionCall(call: ts.CallExpression): boolean {
  return ts.isIdentifier(call.expression) && call.expression.text === 'parameterDescription'
}

function stringLiteralsInside(node: ts.Node): ts.StringLiteralLike[] {
  const literals: ts.StringLiteralLike[] = []
  const visit = (child: ts.Node) => {
    if (ts.isStringLiteralLike(child)) {
      literals.push(child)
      return
    }
    ts.forEachChild(child, visit)
  }
  ts.forEachChild(node, visit)
  return literals
}

function getZodCall(expression: ts.Expression, methodName: string): ts.CallExpression | undefined {
  if (!ts.isCallExpression(expression)) return undefined
  if (!ts.isPropertyAccessExpression(expression.expression)) return undefined
  const propertyAccess = expression.expression
  if (
    propertyAccess.name.text === methodName &&
    ts.isIdentifier(propertyAccess.expression) &&
    propertyAccess.expression.text === 'z'
  ) return expression
  return getZodCall(propertyAccess.expression, methodName)
}

function getObjectSchemaCall(expression: ts.Expression): ts.CallExpression | undefined {
  return (
    getZodCall(expression, 'object') ??
    getZodCall(expression, 'strictObject') ??
    getZodCall(expression, 'looseObject')
  )
}

function hasDescribeCall(expression: ts.Expression): boolean {
  if (!ts.isCallExpression(expression)) return false
  if (!ts.isPropertyAccessExpression(expression.expression)) return false
  if (expression.expression.name.text === 'describe') return true
  return hasDescribeCall(expression.expression.expression)
}

function enumValueCount(expression: ts.Expression): number {
  const enumCall = getZodCall(expression, 'enum')
  const enumValues = enumCall?.arguments[0]
  return enumValues && ts.isArrayLiteralExpression(enumValues) ? enumValues.elements.length : 0
}

function discriminatedUnionKey(call: ts.CallExpression): string | undefined {
  const discriminator = call.arguments[0]
  if (!discriminator || !ts.isStringLiteralLike(discriminator)) return undefined
  return discriminator.text === 'type' || discriminator.text === 'kind' ? discriminator.text : undefined
}

function discriminatedUnionBranchElements(call: ts.CallExpression): ts.NodeArray<ts.Expression> | [] {
  const branches = call.arguments[1]
  return branches && ts.isArrayLiteralExpression(branches) ? branches.elements : []
}

function discriminatedLiteralValue(objectLiteral: ts.ObjectLiteralExpression, discriminator: string): string | undefined {
  const typeProperty = objectLiteral.properties.find((property) =>
    ts.isPropertyAssignment(property) && propertyNameText(property.name) === discriminator
  )
  if (!typeProperty || !ts.isPropertyAssignment(typeProperty)) return undefined
  const literalCall = getZodCall(typeProperty.initializer, 'literal')
  const literalValue = literalCall?.arguments[0]
  return literalValue && ts.isStringLiteralLike(literalValue) ? literalValue.text : undefined
}

function schemaPropertyHasDescription(
  expression: ts.Expression,
  declarations: ReadonlyMap<string, ts.VariableDeclaration>
): boolean {
  if (hasDescribeCall(expression)) return true
  const root = rootSchemaIdentifier(expression)
  if (!root) return false
  const declaration = declarations.get(root.text)
  return !!declaration?.initializer && hasDescribeCall(declaration.initializer)
}

function rootSchemaIdentifier(expression: ts.Expression): ts.Identifier | undefined {
  if (ts.isIdentifier(expression)) return expression
  if (!ts.isCallExpression(expression)) return undefined
  if (!ts.isPropertyAccessExpression(expression.expression)) return undefined
  return rootSchemaIdentifier(expression.expression.expression)
}

function propertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) return name.text
  return undefined
}

function isAgentToolSpecArrayDeclaration(
  declaration: ts.VariableDeclaration,
  sourceFile: ts.SourceFile
): boolean {
  if (!ts.isIdentifier(declaration.name) || !declaration.initializer) return false
  if (!declaration.name.text.endsWith('ToolSpecs')) return false
  if (!declaration.type || !/\bAgentToolSpec\b/.test(declaration.type.getText(sourceFile))) return false
  return ts.isArrayLiteralExpression(declaration.initializer)
}

function hasAgentToolSpecArray(sourceFile: ts.SourceFile): boolean {
  return sourceFile.statements.some((statement) => {
    if (!ts.isVariableStatement(statement)) return false
    return statement.declarationList.declarations.some((declaration) =>
      isAgentToolSpecArrayDeclaration(declaration, sourceFile)
    )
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
  if (ts.isFunctionDeclaration(statement)) return '工具定义文件禁止声明 function；请把实现细节移到相邻普通模块。'
  if (ts.isClassDeclaration(statement)) return '工具定义文件禁止声明 class；请把实现细节移到相邻普通模块。'
  if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) return '工具定义文件禁止堆放类型定义；请内联到工具泛型或移到相邻普通模块。'
  if (ts.isExportAssignment(statement) || ts.isExportDeclaration(statement)) return '工具定义文件只允许在末尾导出一个整体聚合对象或数组。'
  return '工具定义文件禁止放置工具定义以外的顶层实现。'
}

export { toolFileBoundaries }
