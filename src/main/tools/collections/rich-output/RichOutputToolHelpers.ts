import type { ToolContext } from '../../ToolTypes'

function toolRequiresWorkspace(ctx: ToolContext): boolean {
  return ctx.hasWorkspaceRoot()
}

function truncateText(input: string, maxChars: number): string {
  if (maxChars <= 0) return ''
  if (input.length <= maxChars) return input
  if (maxChars <= 1) return '…'
  return `${input.slice(0, maxChars - 1)}…`
}

function normalizeSnippet(input: string): string {
  return input.replaceAll(/\s+/g, ' ').trim()
}

export { normalizeSnippet, toolRequiresWorkspace, truncateText }
