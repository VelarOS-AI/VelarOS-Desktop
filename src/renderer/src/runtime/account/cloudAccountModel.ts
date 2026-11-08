import {
  type CloudAccountPageTarget,
  type CloudAccountRewardsSnapshot,
  type CloudAccountSnapshot,
  type CloudFeedbackSubmission,
  type CloudManagedModelConfig,
  type CloudManagedModelProviderId,
  type CloudSoftwareFeatureAccessSnapshot,
  type CloudVelarManagedModelConfig,
  type CloudWebsitePageTarget,
} from '@velaros/ipc'

import type { ModelPricingCatalog } from '@velaros-ai/velaros/model/contracts'

import { VelarOSWebsiteOrigins } from '@shared/VelarOSOfficialWebsite'

const StandardCloudFeatureAccess: CloudSoftwareFeatureAccessSnapshot = {
  experimentalFeatures: false,
}

export type CloudAccountState =
  | { readonly status: 'loading' }
  | {
      readonly status: 'signed-out'
      readonly reason?: 'session-replaced' | 'device-revoked'
    }
  | { readonly status: 'local-only' }
  | {
      readonly status: 'ready'
      readonly snapshot: CloudAccountSnapshot
      readonly isPreview: boolean
    }

export interface CloudAccountBridge {
  signIn(email: string, password: string): Promise<CloudAccountSnapshot>
  signInWithGoogle(): Promise<CloudAccountSnapshot>
  getSnapshot(): Promise<CloudAccountSnapshot>
  getRewards(): Promise<CloudAccountRewardsSnapshot>
  getPublicModelCostCatalog(): Promise<ModelPricingCatalog>
  updateManagedModelSelection(model: string): Promise<CloudVelarManagedModelConfig>
  signOut(): Promise<void>
  submitFeedback(input: CloudFeedbackSubmission): Promise<{ readonly id: string }>
  openWebsitePage(target: CloudWebsitePageTarget): Promise<void>
  openAccountPage(target: CloudAccountPageTarget): Promise<void>
  onSessionInvalidated(
    listener: (event: { readonly reason: 'session-replaced' | 'device-revoked' }) => void
  ): () => void
  onSnapshotChanged?(listener: (snapshot: CloudAccountSnapshot) => void): () => void
}

export const CloudAccountPreviewQueryKey = 'accountPreview'

export const CloudAccountPreviewSnapshot: CloudAccountSnapshot = {
  account: {
    id: 'preview-account',
    displayName: 'VelarOS User',
    email: 'user@example.com',
    initials: 'VU',
    membershipLevel: 'none',
    registeredAt: '2026-08-15T00:00:00.000Z',
  },
  features: StandardCloudFeatureAccess,
  updatedAt: '2026-08-15T00:00:00.000Z',
}

export const CloudAccountPreviewRewards: CloudAccountRewardsSnapshot = {
  referral: {
    code: 'VELAR2026',
    inviteUrl: `${VelarOSWebsiteOrigins.cn}/register?ref=VELAR2026`,
    registeredCount: 3,
    rewardedCredits: 300,
    rewardCreditsPerRegistration: 100,
    maxRewardedInvites: 10,
    remainingRewardSlots: 7,
  },
  credits: {
    balance: 260,
    totalEarned: 300,
    totalUsed: 40,
    availableAfterServiceLaunch: true,
    activity: [
      {
        id: 'preview-reward',
        kind: 'earned',
        credits: 100,
        label: '邀请奖励',
        status: 'completed',
        createdAt: '2026-08-20T08:00:00.000Z',
      },
      {
        id: 'preview-usage',
        kind: 'spent',
        credits: 40,
        label: 'VelarOS 服务',
        status: 'completed',
        createdAt: '2026-08-21T08:00:00.000Z',
      },
    ],
  },
  updatedAt: '2026-08-21T08:00:00.000Z',
}

/** Authorization is explicit Cloud data and is never inferred from account roles. */
export function isManagedModelServiceAuthorized(config: CloudManagedModelConfig): boolean {
  if (config.unavailableReason === 'not-authorized') return false
  return (
    config.enabled ||
    config.unavailableReason === 'disabled' ||
    config.unavailableReason === 'not-configured' ||
    config.unavailableReason === 'catalog-unavailable'
  )
}

/** 当前列表中的显式授权是模型可见性的唯一来源；离线租约不开放云端模型。 */
export function getAuthorizedCloudManagedModels(
  snapshot: CloudAccountSnapshot
): readonly CloudManagedModelConfig[] {
  if (snapshot.runtime?.connection === 'offline-grace') return []
  return (snapshot.managedModels ?? []).filter(isManagedModelServiceAuthorized)
}

export function formatAccountDate(locale: string, value: string): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(value))
}

export interface CloudFeatureAccess extends CloudSoftwareFeatureAccessSnapshot {
  readonly resolved: boolean
  readonly managedProviderIds: readonly CloudManagedModelProviderId[]
}

/** 账户能力以快照的显式决策为准；界面不再按会员身份重算授权。 */
export function resolveCloudFeatureAccess(state: CloudAccountState): CloudFeatureAccess {
  const ready = state.status === 'ready'
  return {
    ...(ready ? state.snapshot.features : StandardCloudFeatureAccess),
    managedProviderIds: ready
      ? getAuthorizedCloudManagedModels(state.snapshot).map((config) => config.providerId)
      : [],
    resolved: state.status !== 'loading',
  }
}
