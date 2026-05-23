import {
  resolveRunProfileForRuntime,
  RunProfileDefinitions,
} from '@velaros/core/constants/runProfiles'
import type { RunProfileId } from '@velaros/core/types'

const TinyToolAllowList = new Set([
  'list_available_tools',
  'view_tool_map',
  'show_user_action_cards',
  'update_plan',
  'get_plan',
  'switch_run_profile',
])

const ToolPriority = [
  'list_available_tools',
  'show_user_action_cards',
  'update_plan',
  'get_plan',
  'switch_run_profile',
  'view_tool_map',
]

function sortToolsByBudgetPriority(tools: string[]): string[] {
  const priority = new Map(ToolPriority.map((toolName, index) => [toolName, index]))

  return [...tools].sort((left, right) => {
    const leftPriority = priority.get(left) ?? Number.MAX_SAFE_INTEGER
    const rightPriority = priority.get(right) ?? Number.MAX_SAFE_INTEGER
    if (leftPriority !== rightPriority) {
      return leftPriority - rightPriority
    }

    return left.localeCompare(right)
  })
}

function applyRunProfileToolExposure(
  allowedTools: string[],
  profile: RunProfileId,
  options: {
    protectedTools?: readonly string[]
  } = {}
): {
  allowedTools: string[]
  droppedTools: string[]
  maxToolCount: Nullable<number>
} {
  const definition = RunProfileDefinitions[profile]
  const maxToolCount = definition.budget.maxToolCount
  const protectedToolSet = new Set(options.protectedTools ?? [])
  const protectedTools = allowedTools.filter((toolName) => protectedToolSet.has(toolName))
  const candidateTools =
    profile === 'tiny'
      ? allowedTools.filter(
          (toolName) => TinyToolAllowList.has(toolName) || protectedToolSet.has(toolName)
        )
      : allowedTools
  const orderedTools =
    profile === 'tiny' || profile === 'compact'
      ? sortToolsByBudgetPriority(candidateTools)
      : candidateTools
  const protectedFirstTools = [
    ...protectedTools,
    ...orderedTools.filter((toolName) => !protectedToolSet.has(toolName)),
  ]
  const exposedTools = isNumber(maxToolCount)
    ? protectedFirstTools.slice(0, Math.max(maxToolCount, protectedTools.length))
    : protectedFirstTools
  const exposedSet = new Set(exposedTools)

  return {
    allowedTools: exposedTools,
    droppedTools: allowedTools.filter((toolName) => !exposedSet.has(toolName)),
    maxToolCount,
  }
}

export {
  applyRunProfileToolExposure,
  resolveRunProfileForRuntime,
  RunProfileDefinitions,
}
