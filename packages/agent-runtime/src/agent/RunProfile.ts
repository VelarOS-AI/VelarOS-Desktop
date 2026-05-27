import {
  resolveRunProfileForRuntime,
  RunProfileDefinitions,
} from '@velaros/core/constants/runProfiles'
import {
  DefaultToolExposureByCategory,
  DefaultToolExposureByName,
  ToolExposureTierRank,
} from '@velaros/core/constants/toolMetadataCatalog'
import type {
  RunProfileId,
  ToolDescriptor,
  ToolExposurePolicy,
  ToolExposureProfileId,
  ToolExposureProfilePolicy,
  ToolExposureTier,
} from '@velaros/core/types'

interface ResolvedToolExposure {
  tier: ToolExposureTier
  rank: number
  profileExpose?: boolean | 'discoverable'
  rankBoost: number
  categoryRank: number
}

const DefaultToolCategoryRank = Object.fromEntries(
  Object.entries(DefaultToolExposureByCategory).map(([categoryId, exposure]) => [
    categoryId,
    exposure.rank ?? Number.MAX_SAFE_INTEGER,
  ])
) as Record<keyof typeof DefaultToolExposureByCategory, number>

function mergeToolExposurePolicies(
  ...policies: Array<LooseOptional<ToolExposurePolicy>>
): ToolExposurePolicy {
  const merged: ToolExposurePolicy = {}

  for (const policy of policies) {
    if (!policy) {
      continue
    }

    if (policy.tier) {
      merged.tier = policy.tier
    }
    if (isNumber(policy.rank)) {
      merged.rank = policy.rank
    }
    if (policy.profiles) {
      merged.profiles ??= {}
      for (const [profile, profilePolicy] of Object.entries(policy.profiles) as Array<
        [ToolExposureProfileId, ToolExposureProfilePolicy]
      >) {
        merged.profiles[profile] = {
          ...(merged.profiles[profile] ?? {}),
          ...profilePolicy,
        }
      }
    }
  }

  return merged
}

function resolveToolExposure(
  toolName: string,
  profile: RunProfileId,
  descriptor?: ToolDescriptor
): ResolvedToolExposure {
  const categoryExposure = optionalWhenLazy(descriptor, () => DefaultToolExposureByCategory[descriptor!.categoryId])
  const exposure = mergeToolExposurePolicies(
    categoryExposure,
    DefaultToolExposureByName[toolName],
    descriptor?.exposure
  )
  const profilePolicy = exposure.profiles?.[profile]
  const categoryRank = descriptor
    ? DefaultToolCategoryRank[descriptor.categoryId]
    : Number.MAX_SAFE_INTEGER

  return {
    tier: exposure.tier ?? 'specialized',
    rank: exposure.rank ?? Number.MAX_SAFE_INTEGER,
    profileExpose: profilePolicy?.expose,
    rankBoost: profilePolicy?.rankBoost ?? 0,
    categoryRank,
  }
}

function shouldDirectlyExposeTool(input: {
  profile: RunProfileId
  exposure: ResolvedToolExposure
  protected: boolean
}): boolean {
  if (input.protected) {
    return true
  }

  if (isFalse(input.exposure.profileExpose) || input.exposure.profileExpose === 'discoverable') {
    return false
  }

  if (input.profile === 'tiny') {
    return input.exposure.tier === 'essential' || isTrue(input.exposure.profileExpose)
  }

  return true
}

function getToolExposureScore(exposure: ResolvedToolExposure): number {
  return ToolExposureTierRank[exposure.tier] + exposure.rank + exposure.rankBoost
}

function getSchemaSizePenalty(
  toolName: string,
  toolSchemaChars?: Readonly<Record<string, number>>
): number {
  const chars = toolSchemaChars?.[toolName]
  if (!isNumber(chars) || chars <= 0) {
    return 0
  }

  return Math.ceil(chars / 1_000)
}

function sortToolsByBudgetPriority(
  tools: string[],
  profile: RunProfileId,
  toolDescriptorByName: ReadonlyMap<string, ToolDescriptor>,
  toolSchemaChars?: Readonly<Record<string, number>>
): string[] {
  return [...tools].sort((left, right) => {
    const leftExposure = resolveToolExposure(left, profile, toolDescriptorByName.get(left))
    const rightExposure = resolveToolExposure(right, profile, toolDescriptorByName.get(right))
    const leftScore =
      getToolExposureScore(leftExposure) + getSchemaSizePenalty(left, toolSchemaChars)
    const rightScore =
      getToolExposureScore(rightExposure) + getSchemaSizePenalty(right, toolSchemaChars)
    if (leftScore !== rightScore) {
      return leftScore - rightScore
    }

    if (leftExposure.categoryRank !== rightExposure.categoryRank) {
      return leftExposure.categoryRank - rightExposure.categoryRank
    }

    return left.localeCompare(right)
  })
}

function applyRunProfileToolExposure(
  allowedTools: string[],
  profile: RunProfileId,
  options: {
    protectedTools?: readonly string[]
    toolDescriptors?: readonly ToolDescriptor[]
    toolSchemaChars?: Readonly<Record<string, number>>
  } = {}
): {
  allowedTools: string[]
  droppedTools: string[]
  maxToolCount: Nullable<number>
} {
  const definition = RunProfileDefinitions[profile]
  const maxToolCount = definition.budget.maxToolCount
  const protectedToolSet = new Set(options.protectedTools ?? [])
  const toolDescriptorByName = new Map(
    (options.toolDescriptors ?? []).map((tool) => [tool.name, tool])
  )
  const protectedTools = allowedTools.filter((toolName) => protectedToolSet.has(toolName))
  const candidateTools = allowedTools.filter((toolName) =>
    shouldDirectlyExposeTool({
      profile,
      protected: protectedToolSet.has(toolName),
      exposure: resolveToolExposure(toolName, profile, toolDescriptorByName.get(toolName)),
    })
  )
  const orderedTools =
    profile === 'tiny' || profile === 'compact'
      ? sortToolsByBudgetPriority(
          candidateTools,
          profile,
          toolDescriptorByName,
          options.toolSchemaChars
        )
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

export { applyRunProfileToolExposure, resolveRunProfileForRuntime, RunProfileDefinitions }
