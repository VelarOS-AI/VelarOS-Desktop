import type { ModelPricingCatalog } from '@velaros-ai/model/contracts'

import type {
  CloudAccountPageTarget,
  CloudAccountRewardsSnapshot,
  CloudAccountRuntimeStatus,
  CloudManagedModelConfig,
  CloudManagedModelProviderId,
  CloudVelarManagedModelConfig,
  CloudWebsitePageTarget,
} from '@velaros/ipc'
import { VelarOSWebsiteOrigins } from '@shared/VelarOSOfficialWebsite'

interface CloudAccountIdentity {
  readonly id: string
  readonly displayName: string
  readonly email: string
  readonly initials: string
  readonly market?: 'cn' | 'en'
  readonly registeredAt?: string
  readonly membershipLevel: 'none' | 'plus' | 'pro' | 'ultra'
  readonly administrator?: boolean
}

export interface CloudFeatureAccessSnapshot {
  readonly workbenchEditor: true
  readonly pluginMarketplace: true
  readonly experimentalFeatures: boolean
}

export const StandardCloudFeatureAccess: CloudFeatureAccessSnapshot = {
  workbenchEditor: true,
  pluginMarketplace: true,
  experimentalFeatures: false,
}

export interface CloudAccountSnapshot {
  readonly account: CloudAccountIdentity
  readonly features: CloudFeatureAccessSnapshot
  readonly managedModels?: readonly ManagedModelConfig[]
  /** Rolling-upgrade fallback for Cloud versions that only expose Velar. */
  readonly managedModel?: CloudVelarManagedModelConfig
  readonly updatedAt: string
  readonly runtime?: CloudAccountRuntimeStatus
}

export type ManagedModelConfig = CloudManagedModelConfig
type VelarManagedModelConfig = CloudVelarManagedModelConfig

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

interface FeedbackEvidencePackageInput {
  readonly name: string
  readonly mediaType: 'application/zip'
  readonly bytes: Uint8Array
}

export interface FeedbackSubmission {
  readonly message: string
  readonly evidencePackage: FeedbackEvidencePackageInput
  readonly appVersion: string
  readonly platform: string
}

export interface CloudAccountBridge {
  signIn(email: string, password: string): Promise<CloudAccountSnapshot>
  signInWithGoogle(): Promise<CloudAccountSnapshot>
  getSnapshot(): Promise<CloudAccountSnapshot>
  getRewards(): Promise<CloudAccountRewardsSnapshot>
  getPublicModelCostCatalog(): Promise<ModelPricingCatalog>
  updateManagedModelSelection(model: string): Promise<VelarManagedModelConfig>
  signOut(): Promise<void>
  submitFeedback(input: FeedbackSubmission): Promise<{ readonly id: string }>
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

/** Rolling-upgrade normalization: new Cloud uses `managedModels`, old Cloud only has Velar. */
export function getCloudManagedModels(
  snapshot: CloudAccountSnapshot
): readonly ManagedModelConfig[] {
  if (snapshot.runtime?.connection === 'offline-grace') return []
  if (!snapshot.managedModels) return snapshot.managedModel ? [snapshot.managedModel] : []
  if (
    snapshot.managedModel &&
    !snapshot.managedModels.some((config) => config.providerId === 'velar')
  )
    return [...snapshot.managedModels, snapshot.managedModel]
  return snapshot.managedModels
}

/** Authorization is explicit Cloud data and is never inferred from account roles. */
export function isManagedModelServiceAuthorized(config: ManagedModelConfig): boolean {
  if (config.unavailableReason === 'not-authorized') return false
  return (
    config.enabled ||
    config.unavailableReason === 'disabled' ||
    config.unavailableReason === 'not-configured' ||
    config.unavailableReason === 'catalog-unavailable'
  )
}

export function getAuthorizedCloudManagedModels(
  snapshot: CloudAccountSnapshot
): readonly ManagedModelConfig[] {
  return getCloudManagedModels(snapshot).filter(isManagedModelServiceAuthorized)
}

export function getAuthorizedCloudManagedModel(
  snapshot: CloudAccountSnapshot,
  providerId: CloudManagedModelProviderId
): ManagedModelConfig | undefined {
  return getAuthorizedCloudManagedModels(snapshot).find(
    (config) => config.providerId === providerId
  )
}

/**
 * 托管模型 id → 展示名。
 *
 * Cloud 下发的托管模型 id 是不透明串（形如 `Z3B0LTUuNi1zb2w`），只有 `label` 是人读得懂的名字；
 * 用量遥测里落的是 id，界面必须回译，否则「常用模型」会显示成一串编码。
 *
 * 这里**不按授权/在线状态过滤**：历史用量里的模型可能早就停用或掉出目录了，名字照样得显示得出来。
 */
export function buildManagedModelLabelIndex(
  snapshot: CloudAccountSnapshot
): ReadonlyMap<string, string> {
  const labels = new Map<string, string>()
  const collect = (entries: ReadonlyArray<{ id: string; label: string }>): void => {
    for (const entry of entries) {
      const label = entry.label.trim()
      if (label && !labels.has(entry.id)) labels.set(entry.id, label)
    }
  }

  const configs = [...(snapshot.managedModels ?? []), snapshot.managedModel].filter(
    (config): config is ManagedModelConfig => !!config
  )
  for (const config of configs) {
    collect(config.models)
    // Velar 托管的真实可选模型挂在路由策略里，顶层 `models` 只有一个 `velar/auto` 门面。
    if (config.providerId === 'velar') collect(config.routePolicy.models)
  }

  return labels
}

/** Velar 模型服务的授权真值只来自 Cloud 返回的托管模型配置。 */
export function isVelarModelServiceAuthorized(snapshot: CloudAccountSnapshot): boolean {
  return !!getAuthorizedCloudManagedModel(snapshot, 'velar')
}

export function formatAccountDate(locale: string, value: string): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(value))
}
