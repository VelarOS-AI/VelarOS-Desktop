import { defineCheck } from '@velaros-ai/arch-guard'
import {
  collectCodeStyleFiles,
  getCachedSourceFile,
  lineOf,
  snippetOf,
  unwrapParensExpression,
  walk,
} from '@velaros-ai/arch-guard/checks/code-style'
import ts from 'typescript'

const ToolContextCapabilityNames = new Set(['conversation', 'execution'])

/**
 * 工具上下文能力由 ToolContext 构建链路注入。
 *
 * 工具实现里遇到“必须有 execution/conversation 才能执行”的场景，直接用
 * `ctx.execution!` / `ctx.conversation!` 表达内部不变量；不要手写缺失分支把链路
 * 问题包装成业务判断。
 *
 * 唯一反向豁免——审批动词：`awaitConfirmation` / `awaitConfirmationDecision` 不走
 * `ctx.execution!`，必须经 `ctx.approval`（宪章 §4 ApprovalPort 默认 deny）。审批通道类型上
 * 永远存在（无确认通道的宿主得到设计式 deny 端口），故审批读取面既不需要非空断言、也不该落在
 * execution 上——这条豁免由 `velaros/require-approval-port-for-confirmation` 正向拦截。
 */
const preferToolContextNonNullAssertion = defineCheck({
  id: 'velaros/code-style/prefer-tool-context-non-null-assertion',
  title: 'Prefer ToolContext non-null assertion',
  description:
    '工具上下文内部能力必须存在时，使用 `ctx.execution!` / `ctx.conversation!`，不要手写 EXECUTION_CONTEXT_MISSING 防御分支。',
  verifies: [
    '识别 `if (!ctx.execution) throw new AppError("EXECUTION_CONTEXT_MISSING", ...)`。',
    '识别 `if (!ctx.conversation) throw new AppError("EXECUTION_CONTEXT_MISSING", ...)`。',
    '识别 `if (!this.ctx.execution) return ...` 这类把内部链路缺失藏进结果的分支。',
  ],
  tags: ['code-style', 'assertions', 'tool-context'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('ToolContext non-null assertions')
    for (const info of collectCodeStyleFiles(context)) {
      const sourceFile = getCachedSourceFile(context, info)
      walk(sourceFile, (node) => {
        if (!ts.isIfStatement(node)) return

        const capability = readGuardedToolContextCapability(node, sourceFile)
        if (!capability) return

        const line = lineOf(sourceFile, node)
        section.add({
          ruleId: 'prefer-non-null-assertion',
          file: info.relativePath,
          line,
          message: `${info.relativePath}:${line}: "${snippetOf(sourceFile, node)}" 是工具上下文能力的手写缺失分支。这里是内部执行链路不变量，改成局部 \`const ${capability} = ctx.${capability}!\`。`,
          fingerprintInput: `${info.relativePath}::${line}::tool-context-non-null::${capability}`,
        })
      })
    }
  },
})

function readGuardedToolContextCapability(
  node: ts.IfStatement,
  sourceFile: ts.SourceFile
): string | undefined {
  const expression = unwrapParensExpression(node.expression)
  if (!ts.isPrefixUnaryExpression(expression)) return undefined
  if (expression.operator !== ts.SyntaxKind.ExclamationToken) return undefined

  const operand = unwrapParensExpression(expression.operand)
  const capability = readToolContextCapabilityAccess(operand, sourceFile)
  if (!capability) return undefined
  if (!branchHidesMissingCapability(node.thenStatement, sourceFile)) return undefined
  return capability
}

function readToolContextCapabilityAccess(
  expression: ts.Expression,
  sourceFile: ts.SourceFile
): string | undefined {
  if (!ts.isPropertyAccessExpression(expression)) return undefined
  const receiver = expression.expression.getText(sourceFile)
  if (receiver !== 'ctx' && receiver !== 'this.ctx') return undefined
  const capability = expression.name.text
  if (!ToolContextCapabilityNames.has(capability)) return undefined
  return capability
}

function branchHidesMissingCapability(statement: ts.Statement, sourceFile: ts.SourceFile): boolean {
  const statements = ts.isBlock(statement) ? [...statement.statements] : [statement]
  return statements.some((item) => {
    if (ts.isReturnStatement(item)) return true
    return (
      ts.isThrowStatement(item) &&
      (item.expression?.getText(sourceFile).includes('EXECUTION_CONTEXT_MISSING') ?? false)
    )
  })
}

export { preferToolContextNonNullAssertion }
