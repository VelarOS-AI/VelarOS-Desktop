import type { ToolContext } from '../../ToolTypes'

/** rich-output 中需要工作区产物目录的工具通用可用性判断。 */
function toolRequiresWorkspace(ctx: ToolContext): boolean {
  return ctx.hasWorkspaceRoot()
}

/** 按字符数截断文本，并用省略号提示被裁剪。 */
function truncateText(input: string, maxChars: number): string {
  if (maxChars <= 0) return ''
  if (input.length <= maxChars) return input
  if (maxChars <= 1) return '…'
  return `${input.slice(0, maxChars - 1)}…`
}

/** 压缩多余空白，适合生成搜索摘要和网页正文片段。 */
function normalizeSnippet(input: string): string {
  return input.replaceAll(/\s+/g, ' ').trim()
}

export { normalizeSnippet, toolRequiresWorkspace, truncateText }
