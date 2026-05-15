import type { ChatProviderId, TeamModelRouteCategory, TeamStrategy } from '@velaros/core/types'

import { DevOnlyGatewayProviderEnabled } from './features'
import { KnownTeamModelCapabilityOverrides, type ModelCapabilityProfile } from './modelCatalog'

import '../extensions'

type TeamModelCapabilityProfile = ModelCapabilityProfile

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

const ProviderCapabilityAdjustments: Partial<
  Record<ChatProviderId, Partial<TeamModelCapabilityProfile>>
> = {
  openrouter: {
    efficiency: 0.66,
    speed: 0.67,
  },
  openai: {
    quality: 0.74,
    reasoning: 0.74,
    reliability: 0.74,
  },
  deepseek: {
    efficiency: 0.72,
    reasoning: 0.76,
    coding: 0.76,
  },
  ...(DevOnlyGatewayProviderEnabled
    ? {
        airjelly: {
          efficiency: 0.66,
          speed: 0.67,
        },
      }
    : {}),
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
    profile = applyPatch(profile, KnownTeamModelCapabilityOverrides[normalizedModel])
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
