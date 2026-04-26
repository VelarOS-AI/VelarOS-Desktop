import type { ChatProviderId, TeamModelRouteCategory, TeamStrategy } from '@shared/types'

interface TeamModelCapabilityProfile {
  quality: number
  speed: number
  efficiency: number
  reasoning: number
  reliability: number
  classification: number
  planning: number
  scouting: number
  coding: number
  verification: number
  synthesis: number
}

interface TeamModelStrategyWeights {
  quality: number
  speed: number
  efficiency: number
  reasoning: number
  reliability: number
  specialization: number
}

const BaseCapabilityProfile: TeamModelCapabilityProfile = {
  quality: 0.7,
  speed: 0.64,
  efficiency: 0.62,
  reasoning: 0.7,
  reliability: 0.68,
  classification: 0.68,
  planning: 0.7,
  scouting: 0.68,
  coding: 0.7,
  verification: 0.7,
  synthesis: 0.68,
}

const ProviderCapabilityAdjustments: Record<ChatProviderId, Partial<TeamModelCapabilityProfile>> = {
  openrouter: {
    efficiency: 0.66,
    speed: 0.67,
  },
  openai: {
    quality: 0.74,
    reasoning: 0.74,
    reliability: 0.74,
  },
}

const CapabilityOverrides: Record<string, Partial<TeamModelCapabilityProfile>> = {
  'deepseek/deepseek-v3.2': {
    quality: 0.88,
    speed: 0.79,
    efficiency: 0.82,
    reasoning: 0.85,
    reliability: 0.82,
    classification: 0.82,
    planning: 0.85,
    scouting: 0.82,
    coding: 0.88,
    verification: 0.85,
    synthesis: 0.81,
  },
  'deepseek/deepseek-r1-0528': {
    quality: 0.9,
    speed: 0.48,
    efficiency: 0.58,
    reasoning: 0.97,
    reliability: 0.8,
    classification: 0.78,
    planning: 0.95,
    scouting: 0.88,
    coding: 0.8,
    verification: 0.9,
    synthesis: 0.8,
  },
  'xiaomi/mimo-v2-pro': {
    quality: 0.79,
    speed: 0.88,
    efficiency: 0.8,
    reasoning: 0.78,
    reliability: 0.72,
    classification: 0.78,
    planning: 0.78,
    scouting: 0.77,
    coding: 0.76,
    verification: 0.76,
    synthesis: 0.76,
  },
  'minimax/minimax-m2.7': {
    quality: 0.82,
    speed: 0.74,
    efficiency: 0.76,
    reasoning: 0.8,
    reliability: 0.74,
    classification: 0.78,
    planning: 0.8,
    scouting: 0.79,
    coding: 0.78,
    verification: 0.79,
    synthesis: 0.78,
  },
  'minimax/minimax-m2.5': {
    quality: 0.78,
    speed: 0.83,
    efficiency: 0.8,
    reasoning: 0.77,
    reliability: 0.73,
    classification: 0.76,
    planning: 0.77,
    scouting: 0.76,
    coding: 0.75,
    verification: 0.75,
    synthesis: 0.76,
  },
  'minimax/minimax-m1': {
    quality: 0.74,
    speed: 0.85,
    efficiency: 0.84,
    reasoning: 0.72,
    reliability: 0.7,
    classification: 0.72,
    planning: 0.72,
    scouting: 0.72,
    coding: 0.72,
    verification: 0.72,
    synthesis: 0.72,
  },
  'openrouter/elephant-alpha': {
    quality: 0.8,
    speed: 0.68,
    efficiency: 0.71,
    reasoning: 0.83,
    reliability: 0.71,
    classification: 0.77,
    planning: 0.82,
    scouting: 0.8,
    coding: 0.75,
    verification: 0.79,
    synthesis: 0.84,
  },
  'nvidia/nemotron-3-super-120b-a12b': {
    quality: 0.81,
    speed: 0.64,
    efficiency: 0.69,
    reasoning: 0.84,
    reliability: 0.74,
    classification: 0.78,
    planning: 0.84,
    scouting: 0.82,
    coding: 0.77,
    verification: 0.82,
    synthesis: 0.8,
  },
  'openai/gpt-oss-120b': {
    quality: 0.82,
    speed: 0.7,
    efficiency: 0.73,
    reasoning: 0.84,
    reliability: 0.76,
    classification: 0.79,
    planning: 0.84,
    scouting: 0.82,
    coding: 0.82,
    verification: 0.83,
    synthesis: 0.81,
  },
  'z-ai/glm-5.1': {
    quality: 0.84,
    speed: 0.77,
    efficiency: 0.78,
    reasoning: 0.81,
    reliability: 0.75,
    classification: 0.8,
    planning: 0.81,
    scouting: 0.8,
    coding: 0.79,
    verification: 0.8,
    synthesis: 0.82,
  },
  'z-ai/glm-5': {
    quality: 0.81,
    speed: 0.74,
    efficiency: 0.77,
    reasoning: 0.79,
    reliability: 0.73,
    classification: 0.77,
    planning: 0.79,
    scouting: 0.78,
    coding: 0.77,
    verification: 0.78,
    synthesis: 0.79,
  },
  'stepfun/step-3.5-flash': {
    quality: 0.7,
    speed: 0.96,
    efficiency: 0.91,
    reasoning: 0.69,
    reliability: 0.69,
    classification: 0.74,
    planning: 0.69,
    scouting: 0.71,
    coding: 0.68,
    verification: 0.69,
    synthesis: 0.7,
  },
  'moonshotai/kimi-k2-thinking': {
    quality: 0.87,
    speed: 0.52,
    efficiency: 0.62,
    reasoning: 0.93,
    reliability: 0.78,
    classification: 0.79,
    planning: 0.92,
    scouting: 0.89,
    coding: 0.78,
    verification: 0.87,
    synthesis: 0.84,
  },
  'moonshotai/kimi-k2-0905': {
    quality: 0.83,
    speed: 0.73,
    efficiency: 0.76,
    reasoning: 0.81,
    reliability: 0.77,
    classification: 0.77,
    planning: 0.82,
    scouting: 0.81,
    coding: 0.77,
    verification: 0.8,
    synthesis: 0.84,
  },
  'qwen/qwen3-max-thinking': {
    quality: 0.9,
    speed: 0.49,
    efficiency: 0.59,
    reasoning: 0.96,
    reliability: 0.8,
    classification: 0.8,
    planning: 0.95,
    scouting: 0.89,
    coding: 0.8,
    verification: 0.9,
    synthesis: 0.83,
  },
  'qwen/qwen3-coder-next': {
    quality: 0.83,
    speed: 0.75,
    efficiency: 0.77,
    reasoning: 0.77,
    reliability: 0.76,
    classification: 0.73,
    planning: 0.77,
    scouting: 0.76,
    coding: 0.93,
    verification: 0.85,
    synthesis: 0.76,
  },
  'gpt-5.4': {
    quality: 0.96,
    speed: 0.61,
    efficiency: 0.44,
    reasoning: 0.97,
    reliability: 0.94,
    classification: 0.89,
    planning: 0.97,
    scouting: 0.91,
    coding: 0.91,
    verification: 0.92,
    synthesis: 0.91,
  },
  'gpt-5.2': {
    quality: 0.92,
    speed: 0.64,
    efficiency: 0.5,
    reasoning: 0.93,
    reliability: 0.91,
    classification: 0.86,
    planning: 0.93,
    scouting: 0.88,
    coding: 0.87,
    verification: 0.89,
    synthesis: 0.88,
  },
  'gpt-5.4-mini': {
    quality: 0.77,
    speed: 0.93,
    efficiency: 0.84,
    reasoning: 0.76,
    reliability: 0.84,
    classification: 0.79,
    planning: 0.75,
    scouting: 0.76,
    coding: 0.72,
    verification: 0.74,
    synthesis: 0.77,
  },
  'gpt-5.2-codex': {
    quality: 0.9,
    speed: 0.67,
    efficiency: 0.54,
    reasoning: 0.87,
    reliability: 0.9,
    classification: 0.74,
    planning: 0.84,
    scouting: 0.79,
    coding: 0.96,
    verification: 0.93,
    synthesis: 0.79,
  },
  'gpt-5.1-codex-max': {
    quality: 0.94,
    speed: 0.57,
    efficiency: 0.42,
    reasoning: 0.9,
    reliability: 0.91,
    classification: 0.73,
    planning: 0.86,
    scouting: 0.79,
    coding: 0.98,
    verification: 0.94,
    synthesis: 0.79,
  },
  'gpt-5.3-codex': {
    quality: 0.85,
    speed: 0.74,
    efficiency: 0.64,
    reasoning: 0.8,
    reliability: 0.86,
    classification: 0.72,
    planning: 0.8,
    scouting: 0.76,
    coding: 0.91,
    verification: 0.88,
    synthesis: 0.76,
  },
  'gpt-5.3-codex-spark': {
    quality: 0.77,
    speed: 0.98,
    efficiency: 0.9,
    reasoning: 0.73,
    reliability: 0.82,
    classification: 0.69,
    planning: 0.71,
    scouting: 0.69,
    coding: 0.9,
    verification: 0.82,
    synthesis: 0.68,
  },
  'gpt-5.1-codex-mini': {
    quality: 0.74,
    speed: 0.9,
    efficiency: 0.86,
    reasoning: 0.71,
    reliability: 0.8,
    classification: 0.68,
    planning: 0.7,
    scouting: 0.69,
    coding: 0.85,
    verification: 0.8,
    synthesis: 0.68,
  },
  'gpt-4o-mini': {
    quality: 0.72,
    speed: 0.91,
    efficiency: 0.86,
    reasoning: 0.7,
    reliability: 0.8,
    classification: 0.76,
    planning: 0.69,
    scouting: 0.7,
    coding: 0.69,
    verification: 0.72,
    synthesis: 0.74,
  },
  'openai/gpt-4o-mini': {
    quality: 0.72,
    speed: 0.91,
    efficiency: 0.86,
    reasoning: 0.7,
    reliability: 0.8,
    classification: 0.76,
    planning: 0.69,
    scouting: 0.7,
    coding: 0.69,
    verification: 0.72,
    synthesis: 0.74,
  },
}

const StrategyWeights: Record<TeamStrategy, TeamModelStrategyWeights> = {
  fast: {
    quality: 0.12,
    speed: 0.32,
    efficiency: 0.18,
    reasoning: 0.08,
    reliability: 0.08,
    specialization: 0.22,
  },
  balanced: {
    quality: 0.22,
    speed: 0.18,
    efficiency: 0.1,
    reasoning: 0.16,
    reliability: 0.1,
    specialization: 0.24,
  },
  deep: {
    quality: 0.25,
    speed: 0.08,
    efficiency: 0.05,
    reasoning: 0.24,
    reliability: 0.1,
    specialization: 0.28,
  },
}

const RouteCategorySpecialization: Record<
  TeamModelRouteCategory,
  keyof Pick<
    TeamModelCapabilityProfile,
    'classification' | 'planning' | 'scouting' | 'coding' | 'verification' | 'synthesis'
  >
> = {
  classifier: 'classification',
  planner: 'planning',
  scout: 'scouting',
  browser: 'scouting',
  writer: 'coding',
  verifier: 'verification',
  synthesizer: 'synthesis',
}

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function applyPatch(
  profile: TeamModelCapabilityProfile,
  patch?: Partial<TeamModelCapabilityProfile>
): TeamModelCapabilityProfile {
  if (!patch) {
    return profile
  }

  const nextProfile = { ...profile }
  ;(Object.keys(patch) as Array<keyof TeamModelCapabilityProfile>).forEach((key) => {
    const value = patch[key]
    if (typeof value !== 'number') {
      return
    }

    nextProfile[key] = value
  })

  return nextProfile
}

function applyModelNameHeuristics(
  profile: TeamModelCapabilityProfile,
  normalizedModel: string
): TeamModelCapabilityProfile {
  let nextProfile = { ...profile }

  if (
    normalizedModel.includes('mini') ||
    normalizedModel.includes('flash') ||
    normalizedModel.includes('spark')
  ) {
    nextProfile = applyPatch(nextProfile, {
      quality: nextProfile.quality - 0.08,
      speed: nextProfile.speed + 0.16,
      efficiency: nextProfile.efficiency + 0.14,
      reasoning: nextProfile.reasoning - 0.08,
    })
  }

  if (
    normalizedModel.includes('thinking') ||
    normalizedModel.includes('/r1') ||
    normalizedModel.includes('-r1') ||
    normalizedModel.includes('reason')
  ) {
    nextProfile = applyPatch(nextProfile, {
      speed: nextProfile.speed - 0.15,
      efficiency: nextProfile.efficiency - 0.06,
      reasoning: nextProfile.reasoning + 0.16,
      planning: nextProfile.planning + 0.1,
      scouting: nextProfile.scouting + 0.07,
      verification: nextProfile.verification + 0.08,
    })
  }

  if (normalizedModel.includes('coder') || normalizedModel.includes('codex')) {
    nextProfile = applyPatch(nextProfile, {
      coding: nextProfile.coding + 0.16,
      verification: nextProfile.verification + 0.07,
      synthesis: nextProfile.synthesis - 0.03,
    })
  }

  if (
    normalizedModel.includes('max') ||
    normalizedModel.includes('pro') ||
    normalizedModel.includes('120b')
  ) {
    nextProfile = applyPatch(nextProfile, {
      quality: nextProfile.quality + 0.05,
      reasoning: nextProfile.reasoning + 0.05,
      speed: nextProfile.speed - 0.05,
      efficiency: nextProfile.efficiency - 0.04,
    })
  }

  if (normalizedModel.includes('oss')) {
    nextProfile = applyPatch(nextProfile, {
      efficiency: nextProfile.efficiency + 0.03,
      reliability: nextProfile.reliability - 0.02,
    })
  }

  if (normalizedModel.includes('deepseek')) {
    nextProfile = applyPatch(nextProfile, {
      reasoning: nextProfile.reasoning + 0.03,
      coding: nextProfile.coding + 0.03,
    })
  }

  if (normalizedModel.startsWith('gpt-5.')) {
    nextProfile = applyPatch(nextProfile, {
      quality: nextProfile.quality + 0.03,
      reasoning: nextProfile.reasoning + 0.03,
      reliability: nextProfile.reliability + 0.03,
    })
  }

  ;(Object.keys(nextProfile) as Array<keyof TeamModelCapabilityProfile>).forEach((key) => {
    nextProfile[key] = clampUnit(nextProfile[key])
  })

  return nextProfile
}

export function getTeamModelCapabilityProfile(
  providerId: ChatProviderId,
  model: string
): TeamModelCapabilityProfile {
  const normalizedModel = model.trim().toLowerCase()
  let profile = applyPatch(BaseCapabilityProfile, ProviderCapabilityAdjustments[providerId])

  if (!normalizedModel.isBlank) {
    profile = applyPatch(profile, CapabilityOverrides[normalizedModel])
    profile = applyModelNameHeuristics(profile, normalizedModel)
  }

  return profile
}

export function scoreTeamModelCandidate(
  providerId: ChatProviderId,
  model: string,
  category: TeamModelRouteCategory,
  strategy: TeamStrategy
): number {
  const profile = getTeamModelCapabilityProfile(providerId, model)
  const weights = StrategyWeights[strategy]
  const specialization = profile[RouteCategorySpecialization[category]]

  return (
    profile.quality * weights.quality +
    profile.speed * weights.speed +
    profile.efficiency * weights.efficiency +
    profile.reasoning * weights.reasoning +
    profile.reliability * weights.reliability +
    specialization * weights.specialization
  )
}
