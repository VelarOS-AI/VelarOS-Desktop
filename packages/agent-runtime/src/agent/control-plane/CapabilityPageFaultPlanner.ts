import type { ToolDescriptor } from '@velaros/core/types'

import type { ToolPageFault } from './AgentRunPlan'

interface ResolveCapabilityPageFaultsInput {
  requestedForcedToolChoice?: { type: 'tool'; toolName: string } | null
  resolvedForcedToolChoice?: { type: 'tool'; toolName: string } | null
  enabledToolDescriptors: readonly ToolDescriptor[]
  baseAllowedToolNames: readonly string[]
  droppedToolNames: readonly string[]
  budgetOverrideToolNames: readonly string[]
  collectNewlyEvictedPagedInTools?: (evictedToolNames: readonly string[]) => readonly string[]
}

function resolveCapabilityPageFaults(input: ResolveCapabilityPageFaultsInput): ToolPageFault[] {
  const forcedToolPageFaults =
    input.requestedForcedToolChoice && !input.resolvedForcedToolChoice
      ? [
          resolveForcedToolPageFault({
            toolName: input.requestedForcedToolChoice.toolName,
            enabledToolDescriptors: input.enabledToolDescriptors,
            baseAllowedToolNames: input.baseAllowedToolNames,
            droppedToolNames: input.droppedToolNames,
          }),
        ]
      : []

  return dedupePageFaults([
    ...forcedToolPageFaults,
    ...resolvePagedInToolEvictionPageFaults({
      budgetOverrideToolNames: input.budgetOverrideToolNames,
      droppedToolNames: input.droppedToolNames,
      enabledToolDescriptors: input.enabledToolDescriptors,
      collectNewlyEvictedPagedInTools: input.collectNewlyEvictedPagedInTools,
    }),
  ])
}

function resolveForcedToolPageFault(input: {
  toolName: string
  enabledToolDescriptors: readonly ToolDescriptor[]
  baseAllowedToolNames: readonly string[]
  droppedToolNames: readonly string[]
}): ToolPageFault {
  const descriptor = input.enabledToolDescriptors.find((tool) => tool.name === input.toolName)
  const category = descriptor?.categoryId ? { categoryId: descriptor.categoryId } : {}
  if (input.droppedToolNames.includes(input.toolName)) {
    return {
      toolName: input.toolName,
      ...category,
      reason: 'schema-budget',
      recoveryHint: 'page-out-other-tools',
    }
  }

  if (!input.baseAllowedToolNames.includes(input.toolName)) {
    return {
      toolName: input.toolName,
      ...category,
      reason: 'role-boundary',
      recoveryHint: 'stop',
    }
  }

  return {
    toolName: input.toolName,
    ...category,
    reason: 'runtime-unavailable',
    recoveryHint: 'request-user-action',
  }
}

function resolvePagedInToolEvictionPageFaults(input: {
  budgetOverrideToolNames: readonly string[]
  droppedToolNames: readonly string[]
  enabledToolDescriptors: readonly ToolDescriptor[]
  collectNewlyEvictedPagedInTools?: (evictedToolNames: readonly string[]) => readonly string[]
}): ToolPageFault[] {
  const pagedIn = new Set(input.budgetOverrideToolNames)
  const evicted = input.droppedToolNames.filter((toolName) => pagedIn.has(toolName))
  if (evicted.isEmpty) {
    input.collectNewlyEvictedPagedInTools?.([])
    return []
  }

  const evictedSet = new Set(evicted)
  const newlyEvicted =
    input.collectNewlyEvictedPagedInTools?.(evicted)?.filter((toolName) =>
      evictedSet.has(toolName)
    ) ?? evicted
  const seen = new Set<string>()

  return newlyEvicted.flatMap((toolName) => {
    if (seen.has(toolName)) {
      return []
    }
    seen.add(toolName)

    const descriptor = input.enabledToolDescriptors.find((tool) => tool.name === toolName)
    const category = descriptor?.categoryId ? { categoryId: descriptor.categoryId } : {}
    return [
      {
        toolName,
        ...category,
        reason: 'schema-budget' as const,
        recoveryHint: 'page-out-other-tools' as const,
      },
    ]
  })
}

function dedupePageFaults(pageFaults: readonly ToolPageFault[]): ToolPageFault[] {
  const seen = new Set<string>()
  const deduped: ToolPageFault[] = []
  for (const pageFault of pageFaults) {
    const key = `${pageFault.toolName}:${pageFault.reason}:${pageFault.recoveryHint}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    deduped.push(pageFault)
  }

  return deduped
}

export { resolveCapabilityPageFaults }
export type { ResolveCapabilityPageFaultsInput }
