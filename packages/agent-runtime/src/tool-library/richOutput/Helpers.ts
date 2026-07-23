import type { KernelToolContext as ToolContext } from '../KernelToolContext'

/**
 * rich-output 中需要工作区产物目录的工具通用可用性判断。
 * 判据是执行根而非 Project 空间(与 office 工具族同款修复):system 空间回落会话 scratch 根,
 * .velaros/artifacts 产物目录在任何有执行根的空间都可用。曾用 ctx.hasWorkspaceRoot()
 * (Project-only),导致 produce_artifact 在 system 空间 runtime.unavailable(真机实锤,
 * 模型被迫退路 show_widget)。
 */
export function toolRequiresWorkspace(ctx: ToolContext): boolean {
  try {
    return !!ctx.workspace.getRootPath()
  } catch {
    return false
  }
}

/** 按字符数截断文本，并用省略号提示被裁剪。 */
export function truncateText(input: string, maxChars: number): string {
  if (maxChars <= 0) return ''
  if (input.length <= maxChars) return input
  if (maxChars <= 1) return '…'
  return `${input.slice(0, maxChars - 1)}…`
}

/** 压缩多余空白，适合生成搜索摘要和网页正文片段。 */
export function normalizeSnippet(input: string): string {
  return input.replaceAll(/\s+/g, ' ').trim()
}
