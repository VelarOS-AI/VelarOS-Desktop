import { isArray, isNumber,isObject, isString } from '@velaros-ai/core'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { createLocalStorageJsonStore } from '@utils/storage'

import type { OnboardingOptionalFeature } from './onboardingOptionalFeatures'

export type { OnboardingOptionalFeature } from './onboardingOptionalFeatures'

export type OnboardingRole = 'developer' | 'product' | 'operations' | 'student' | 'other'
export type OnboardingExperience = 'new' | 'familiar' | 'advanced'
export interface OnboardingProfile {
  role: OnboardingRole
  experience: OnboardingExperience
  primaryInterest: WorkspaceSpaceKind
  /** 用户主动勾选后才进入对应的进阶功能教学。 */
  featureInterests: OnboardingOptionalFeature[]
  updatedAt: number
}

interface OnboardingProfileState {
  profile: Nullable<OnboardingProfile>
}

const RoleValues = new Set<OnboardingRole>([
  'developer',
  'product',
  'operations',
  'student',
  'other',
])
const ExperienceValues = new Set<OnboardingExperience>(['new', 'familiar', 'advanced'])
const InterestValues = new Set<WorkspaceSpaceKind>(['system', 'project', 'browser'])
const OptionalFeatureValues = new Set<OnboardingOptionalFeature>([
  'scheduled-tasks',
  'memory',
  'skills',
  'velaros-control',
  'office',
  'widget',
  'html-artifact',
])
function normalizeOnboardingProfileState(value: unknown): OnboardingProfileState {
  if (!isObject(value)) return { profile: null }
  const rawProfile = (value as { profile?: unknown }).profile
  if (!isObject(rawProfile)) return { profile: null }
  const profile = rawProfile as Partial<OnboardingProfile>
  if (
    !isString(profile.role) ||
    !RoleValues.has(profile.role as OnboardingRole) ||
    !isString(profile.experience) ||
    !ExperienceValues.has(profile.experience as OnboardingExperience) ||
    !isString(profile.primaryInterest) ||
    !InterestValues.has(profile.primaryInterest as WorkspaceSpaceKind)
  )
    return { profile: null }

  return {
    profile: {
      role: profile.role as OnboardingRole,
      experience: profile.experience as OnboardingExperience,
      primaryInterest: profile.primaryInterest as WorkspaceSpaceKind,
      featureInterests: isArray(profile.featureInterests)
        ? profile.featureInterests.filter(
            (feature): feature is OnboardingOptionalFeature =>
              isString(feature) &&
              OptionalFeatureValues.has(feature as OnboardingOptionalFeature)
          )
        : [],
      updatedAt: isNumber(profile.updatedAt) ? profile.updatedAt : 0,
    },
  }
}

const onboardingProfileStore = createLocalStorageJsonStore<OnboardingProfileState>({
  key: 'velaros.onboarding.profile.v2',
  fallback: () => ({ profile: null }),
  normalize: normalizeOnboardingProfileState,
})

export function readOnboardingProfile(): Nullable<OnboardingProfile> {
  return onboardingProfileStore.read().profile
}

export function saveOnboardingProfile(
  profile: Omit<OnboardingProfile, 'updatedAt'>
): OnboardingProfile {
  const next = {
    ...profile,
    updatedAt: Date.now(),
  }
  onboardingProfileStore.write({ profile: next })
  return next
}
