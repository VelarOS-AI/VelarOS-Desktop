import { z } from 'zod'

const ToolInputBoundMessages = {
  readUpperBoundRequired: '必须提供 endLine 或 maxChars，用于限制读取范围',
  lineRangeOrder: 'endLine 必须大于或等于 startLine',
  recursiveMaxDepthRequired: 'recursive=true 时必须提供 maxDepth，用于限制递归范围',
  contentSearchPerFileLimitRequired: 'content 模式必须提供 maxResultsPerFile，用于限制单文件结果数量',
} as const

interface BoundedReadInput {
  startLine?: number
  endLine?: number
  maxChars?: number
}

interface RecursiveTraversalInput {
  recursive?: boolean
  maxDepth?: number
}

interface ContentSearchInput {
  mode?: 'paths' | 'content'
  maxResultsPerFile?: number
}

function addCustomIssue(
  refinementContext: z.RefinementCtx,
  path: string[],
  message: string,
): void {
  refinementContext.addIssue({
    code: z.ZodIssueCode.custom,
    path,
    message,
  })
}

function requiredResultLimit(max: number, description: string) {
  return z.number().int().positive().max(max).describe(description)
}

function requiredPositiveMaxDepth(max: number, description: string) {
  return z.number().int().positive().max(max).describe(description)
}

function requiredNonNegativeMaxDepth(max: number, description: string) {
  return z.number().int().min(0).max(max).describe(description)
}

function optionalReadStartLine(description: string) {
  return z.number().int().positive().optional().describe(description)
}

function optionalReadEndLine(description: string) {
  return z.number().int().positive().optional().describe(description)
}

function optionalReadMaxChars(max: number, description: string) {
  return z.number().int().positive().max(max).optional().describe(description)
}

function refineBoundedReadInput(
  value: BoundedReadInput,
  refinementContext: z.RefinementCtx,
): void {
  if (
    typeof value.startLine === 'number'
    && typeof value.endLine === 'number'
    && value.startLine > value.endLine
  ) {
    addCustomIssue(
      refinementContext,
      ['endLine'],
      ToolInputBoundMessages.lineRangeOrder,
    )
  }

  if (typeof value.endLine !== 'number' && typeof value.maxChars !== 'number') {
    addCustomIssue(
      refinementContext,
      ['endLine'],
      ToolInputBoundMessages.readUpperBoundRequired,
    )
  }
}

function refineRecursiveTraversalInput(
  value: RecursiveTraversalInput,
  refinementContext: z.RefinementCtx,
): void {
  if (value.recursive === true && typeof value.maxDepth !== 'number') {
    addCustomIssue(
      refinementContext,
      ['maxDepth'],
      ToolInputBoundMessages.recursiveMaxDepthRequired,
    )
  }
}

function refineContentSearchInput(
  value: ContentSearchInput,
  refinementContext: z.RefinementCtx,
): void {
  if ((value.mode ?? 'paths') === 'content' && typeof value.maxResultsPerFile !== 'number') {
    addCustomIssue(
      refinementContext,
      ['maxResultsPerFile'],
      ToolInputBoundMessages.contentSearchPerFileLimitRequired,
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
