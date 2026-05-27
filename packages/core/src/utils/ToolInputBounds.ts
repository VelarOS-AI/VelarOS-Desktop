import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from './ToolDescription'

/**
 * 工具输入边界校验文案。
 *
 * 这些提示会返回给模型/前端，目的是强制读文件、递归遍历、全文搜索都带上上限，
 * 避免一次工具调用吞掉过多上下文或扫完整个仓库。
 */
const ToolInputBoundMessages = {
  readUpperBoundRequired: '必须提供 endLine 或 maxChars，用于限制读取范围',
  lineRangeOrder: 'endLine 必须大于或等于 startLine',
  recursiveMaxDepthRequired: 'recursive=true 时必须提供 maxDepth，用于限制递归范围',
  contentSearchPerFileLimitRequired:
    'content 模式必须提供 maxResultsPerFile，用于限制单文件结果数量',
} as const

/** 带上界的文件读取输入。 */
interface BoundedReadInput {
  /** 可选起始行；没有 endLine/maxChars 时不能单独构成安全范围。 */
  startLine?: number
  /** 读取结束行。 */
  endLine?: number
  /** 读取字符上限。 */
  maxChars?: number
}

/** 递归目录遍历输入。 */
interface RecursiveTraversalInput {
  /** 是否递归进入子目录。 */
  recursive?: boolean
  /** 递归最大深度。 */
  maxDepth?: number
}

/** 内容搜索输入。 */
interface ContentSearchInput {
  /** paths 只搜路径，content 会读取文件内容。 */
  mode?: 'paths' | 'content'
  /** content 模式下单文件最大命中数。 */
  maxResultsPerFile?: number
}

/** 往 zod refinement 上追加自定义问题，统一 path/message 写法。 */
function addCustomIssue(refinementContext: z.RefinementCtx, path: string[], message: string): void {
  refinementContext.addIssue({
    code: z.ZodIssueCode.custom,
    path,
    message,
  })
}

/** 必填正整数结果上限，常用于 maxResults。 */
function requiredResultLimit(max: number, description: string) {
  return z.number().int().positive().max(max).describe(parameterDescription({ description }))
}

/** 必填正整数递归深度，适合要求至少进入一层子目录的工具。 */
function requiredPositiveMaxDepth(max: number, description: string) {
  return z.number().int().positive().max(max).describe(parameterDescription({ description }))
}

/** 必填非负递归深度，允许 maxDepth=0 表示只处理当前层。 */
function requiredNonNegativeMaxDepth(max: number, description: string) {
  return z.number().int().min(0).max(max).describe(parameterDescription({ description }))
}

/** 可选起始行 schema，统一要求正整数。 */
function optionalReadStartLine(description: string) {
  return z.number().int().positive().optional().describe(parameterDescription({ description }))
}

/** 可选结束行 schema，统一要求正整数。 */
function optionalReadEndLine(description: string) {
  return z.number().int().positive().optional().describe(parameterDescription({ description }))
}

/** 可选字符上限 schema，工具可传入各自的最大值。 */
function optionalReadMaxChars(max: number, description: string) {
  return z.number().int().positive().max(max).optional().describe(parameterDescription({ description }))
}

/** 校验读文件输入必须有上界，并且 startLine <= endLine。 */
function refineBoundedReadInput(value: BoundedReadInput, refinementContext: z.RefinementCtx): void {
  // 行号范围倒置时直接指出 endLine，方便模型修正参数。
  if (
    isNumber(value.startLine) &&
    isNumber(value.endLine) &&
    value.startLine > value.endLine
  ) {
    addCustomIssue(refinementContext, ['endLine'], ToolInputBoundMessages.lineRangeOrder)
  }

  // endLine 或 maxChars 至少要有一个，防止无边界读取大文件。
  if (!isNumber(value.endLine) && !isNumber(value.maxChars)) {
    addCustomIssue(refinementContext, ['endLine'], ToolInputBoundMessages.readUpperBoundRequired)
  }
}

/** recursive=true 时必须给 maxDepth，避免无上限遍历。 */
function refineRecursiveTraversalInput(
  value: RecursiveTraversalInput,
  refinementContext: z.RefinementCtx
): void {
  if (value.recursive && !isNumber(value.maxDepth)) {
    addCustomIssue(
      refinementContext,
      ['maxDepth'],
      ToolInputBoundMessages.recursiveMaxDepthRequired
    )
  }
}

/** content 模式必须限制单文件命中数，paths 模式不需要。 */
function refineContentSearchInput(
  value: ContentSearchInput,
  refinementContext: z.RefinementCtx
): void {
  if ((value.mode ?? 'paths') === 'content' &&!isNumber(value.maxResultsPerFile)) {
    addCustomIssue(
      refinementContext,
      ['maxResultsPerFile'],
      ToolInputBoundMessages.contentSearchPerFileLimitRequired
    )
  }
}

export {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
  refineContentSearchInput,
  refineRecursiveTraversalInput,
  requiredNonNegativeMaxDepth,
  requiredPositiveMaxDepth,
  requiredResultLimit,
  ToolInputBoundMessages,
}
