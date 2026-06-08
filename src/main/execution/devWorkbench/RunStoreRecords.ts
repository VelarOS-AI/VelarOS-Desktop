import type { DevWorkbenchEventRecord, DevWorkbenchRunRecord, DevWorkbenchRunStatus } from '@velaros/core/types'

function buildDevWorkbenchResumeBrief(
  run: DevWorkbenchRunRecord,
  events: DevWorkbenchEventRecord[]
): string {
  if (run.continuationBrief.trim()) {
    // 显式 continuationBrief 优先于自动事件摘要。
    return run.continuationBrief.trim()
  }

  // 事件以最新在前存储，这里反转成时间正序后取最近几条。
  const recentEvents = [...events]
    .reverse()
    .slice(-8)
    .map((event) => `- ${event.kind}: ${event.title}${event.summary ? ` - ${event.summary}` : ''}`)
    .join('\n')

  return [
    `Dev workbench run: ${run.id}`,
    `Workspace: ${run.workspaceRoot}`,
    `Objective: ${run.objective}`,
    `Status: ${run.status}`,
    `Phase: ${run.phase}`,
    `Current step: ${run.currentStep || '-'}`,
    recentEvents ? `Recent events:\n${recentEvents}` : 'Recent events: none',
    'Continue from this ledger, inspect the current diff before editing, and run relevant verification before concluding.',
  ].join('\n')
}

function isDevWorkbenchTerminalStatus(status: DevWorkbenchRunStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'aborted'
}

function normalizeDevWorkbenchRunStoreLimit(
  limit: number | undefined,
  fallback: number,
  max: number
): number {
  return Math.max(1, Math.min(limit ?? fallback, max))
}

export {
  buildDevWorkbenchResumeBrief,
  isDevWorkbenchTerminalStatus,
  normalizeDevWorkbenchRunStoreLimit,
}
