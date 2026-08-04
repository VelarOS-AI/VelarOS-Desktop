import type { ModelPricingCatalog } from '@velaros-ai/model/contracts'

import type { CloudAccountPageTarget, CloudModelBillingQuery, CloudModelBillingSummary, CloudSupportChatRequest, CloudSupportChatResponse, CloudWebsitePageTarget } from '@velaros/ipc'

export type SoftwareBillingInterval = 'month' | 'year' | 'one-time' | 'none'

export type SoftwareAccessKind =
  | 'subscription'
  | 'fixed-term'
  | 'lifetime'
  | 'activation-code'
  | 'redeem-code'
  | 'admin-grant'
  | 'trial'
  | 'none'

export type SoftwareAccessStatus = 'active' | 'canceling' | 'past-due' | 'expired' | 'none'

export interface CloudAccountIdentity {
  readonly id: string
  readonly displayName: string
  readonly email: string
  readonly initials: string
  readonly market?: 'cn' | 'en'
  readonly registeredAt?: string
  readonly official?: boolean
  readonly administrator?: boolean
}

export interface SoftwareEntitlementSnapshot {
  readonly offerLabel: string
  readonly billingInterval: SoftwareBillingInterval
  readonly accessKind: SoftwareAccessKind
  readonly status: SoftwareAccessStatus
  readonly renewsAt?: string
  readonly validUntil?: string
  readonly updatesUntil?: string
}

export interface CloudFeatureAccessSnapshot {
  readonly workbenchEditor: boolean
  readonly pluginMarketplace: boolean
  readonly experimentalFeatures: boolean
}

export const StandardCloudFeatureAccess: CloudFeatureAccessSnapshot = {
  workbenchEditor: true,
  pluginMarketplace: true,
  experimentalFeatures: false,
}

export interface ApiBalanceBucket {
  readonly remainingMicros: number
  readonly limitMicros?: number
  readonly resetsAt?: string
}

export interface ApiBalanceSnapshot {
  readonly currency: string
  readonly included: ApiBalanceBucket
  readonly purchased: ApiBalanceBucket
  readonly promotional: ApiBalanceBucket
  readonly totalRemainingMicros: number
}

export interface CloudAccountLinks {
  readonly manageSubscription: string
  readonly topUpApiBalance: string
}

export interface CloudAccountSnapshot {
  readonly account: CloudAccountIdentity
  readonly software: SoftwareEntitlementSnapshot
  readonly campaign?: {
    readonly market: 'cn' | 'en'
    readonly phase: 'free-access' | 'promotional-pricing' | 'standard-pricing'
    readonly freeAccessEndsAt?: string
    readonly promotionalPricingStartsAt?: string
    readonly promotionalPricingEndsAt?: string
  }
  readonly features: CloudFeatureAccessSnapshot
  readonly api: ApiBalanceSnapshot
  readonly links: CloudAccountLinks
  readonly managedModel?: ManagedModelConfig
  readonly updatedAt: string
}

export interface ManagedModelConfig {
  readonly enabled: boolean
  readonly providerId: 'velar'
  readonly displayName: 'Velar'
  readonly managed: true
  readonly protocol: 'openai-chat-completions'
  readonly endpointPath: '/v1/model'
  readonly defaultModel: 'velar/auto'
  readonly routePolicy: {
    readonly selectedTier: ManagedModelTier
    readonly tiers: ReadonlyArray<{
      readonly tier: ManagedModelTier
      readonly displayName: string
      readonly status: 'available' | 'disabled' | 'not-configured'
      readonly billing: 'monthly-request-quota' | 'velar-credits'
      readonly quota?: {
        readonly periodKey: string
        readonly used: number
        readonly limit: number
        readonly remaining: number
        readonly resetsAt: string
      }
    }>
  }
  readonly models: ReadonlyArray<{
    readonly id: string
    readonly label: string
    readonly task:
      | 'auto'
      | 'chat'
      | 'coding'
      | 'browser'
      | 'vision'
      | 'background'
      | 'fast'
      | 'embedding'
  }>
}

export type ManagedModelTier = 'free' | 'lite' | 'balance' | 'pro' | 'extra'

export interface ReferralBenefitSnapshot {
  readonly code: string
  readonly inviteUrl: string
  readonly registeredCount: number
  readonly purchasedCount: number
  readonly rewardedDays: number
  readonly maxRewardedInvites: number
  readonly remainingRewardSlots: number
  readonly registrationRewardDays: number
  readonly purchaseRewardDays: number
}

export interface AccountBenefitsSnapshot {
  readonly referral: ReferralBenefitSnapshot
  readonly updatedAt: string
}

export interface RedeemCodeResult {
  readonly redeemed: true
  readonly softwareDays: number
  readonly modelCreditMicros: number
  readonly softwareValidUntil?: string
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

export type FeedbackImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

export interface FeedbackImageInput {
  readonly name: string
  readonly mediaType: FeedbackImageMediaType
  readonly bytes: Uint8Array
}

export interface FeedbackSubmission {
  readonly message: string
  readonly images: readonly FeedbackImageInput[]
  readonly appVersion?: string
  readonly platform?: string
}

export interface CloudAccountBridge {
  signIn(email: string, password: string): Promise<CloudAccountSnapshot>
  signInWithGoogle(): Promise<CloudAccountSnapshot>
  getSnapshot(): Promise<CloudAccountSnapshot>
  getBenefits(): Promise<AccountBenefitsSnapshot>
  getModelPricing(): Promise<ModelPricingCatalog>
  getModelBilling(query?: CloudModelBillingQuery): Promise<CloudModelBillingSummary>
  updateManagedModelTier(tier: ManagedModelTier): Promise<ManagedModelConfig>
  redeemCode(code: string): Promise<RedeemCodeResult>
  signOut(): Promise<void>
  submitFeedback(input: FeedbackSubmission): Promise<{ readonly id: string }>
  askSupport(input: CloudSupportChatRequest): Promise<CloudSupportChatResponse>
  openWebsitePage(target: CloudWebsitePageTarget): Promise<void>
  openAccountPage(target: CloudAccountPageTarget): Promise<void>
  onSessionInvalidated(
    listener: (event: { readonly reason: 'session-replaced' | 'device-revoked' }) => void
  ): () => void
}

export const CloudAccountPreviewQueryKey = 'accountPreview'

export const CloudAccountPreviewSnapshot: CloudAccountSnapshot = {
  account: {
    id: 'preview-account',
    displayName: 'VelarOS User',
    email: 'user@example.com',
    initials: 'VU',
    registeredAt: '2026-07-05T00:00:00.000Z',
  },
  software: {
    offerLabel: 'VelarOS Annual',
    billingInterval: 'year',
    accessKind: 'subscription',
    status: 'active',
    renewsAt: '2027-07-11T00:00:00.000Z',
    updatesUntil: '2027-07-11T00:00:00.000Z',
  },
  features: {
    workbenchEditor: true,
    pluginMarketplace: true,
    experimentalFeatures: false,
  },
  api: {
    currency: 'USD',
    included: {
      remainingMicros: 18_420_000,
      limitMicros: 25_000_000,
      resetsAt: '2026-08-11T00:00:00.000Z',
    },
    purchased: { remainingMicros: 7_600_000 },
    promotional: { remainingMicros: 2_000_000 },
    totalRemainingMicros: 28_020_000,
  },
  links: {
    manageSubscription: 'https://example.invalid/account/subscription',
    topUpApiBalance: 'https://example.invalid/account/api-balance',
  },
  managedModel: {
    enabled: true,
    providerId: 'velar',
    displayName: 'Velar',
    managed: true,
    protocol: 'openai-chat-completions',
    endpointPath: '/v1/model',
    defaultModel: 'velar/auto',
    routePolicy: {
      selectedTier: 'lite',
      tiers: [
        {
          tier: 'free',
          displayName: 'Free',
          status: 'available',
          billing: 'monthly-request-quota',
        },
        {
          tier: 'lite',
          displayName: 'Lite',
          status: 'available',
          billing: 'velar-credits',
        },
        {
          tier: 'balance',
          displayName: 'Balance',
          status: 'available',
          billing: 'velar-credits',
        },
        {
          tier: 'pro',
          displayName: 'Pro',
          status: 'available',
          billing: 'velar-credits',
        },
        {
          tier: 'extra',
          displayName: 'Extra',
          status: 'available',
          billing: 'velar-credits',
        },
      ],
    },
    models: [{ id: 'velar/auto', label: 'Velar Auto', task: 'auto' }],
  },
  updatedAt: '2026-07-11T08:00:00.000Z',
}

export const CloudAccountPreviewBenefits: AccountBenefitsSnapshot = {
  referral: {
    code: 'VELAR2026',
    inviteUrl: 'https://example.invalid/register?ref=VELAR2026',
    registeredCount: 3,
    purchasedCount: 1,
    rewardedDays: 35,
    maxRewardedInvites: 10,
    remainingRewardSlots: 7,
    registrationRewardDays: 7,
    purchaseRewardDays: 14,
  },
  updatedAt: '2026-07-11T08:00:00.000Z',
}

export function formatAccountDate(locale: string, value: string): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(value))
}
