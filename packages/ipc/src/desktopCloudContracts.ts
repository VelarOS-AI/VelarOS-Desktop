/** Desktop 云服务产品契约。VelarOS Desktop 永久免费，Cloud 只持有账户、官方模型与反馈能力。 */

export type CloudWebsitePageTarget = 'register' | 'privacy-product-improvement'
export type CloudAccountPageTarget = 'manageDevices' | 'credits'

export interface CloudAccountIdentitySnapshot {
  id: string
  displayName: string
  email: string
  initials: string
  market?: 'cn' | 'en'
  registeredAt?: string
  membershipLevel: 'none' | 'plus' | 'pro' | 'ultra'
  administrator?: boolean
}

export interface CloudSoftwareFeatureAccessSnapshot {
  workbenchEditor: true
  pluginMarketplace: true
  experimentalFeatures: boolean
}

export interface CloudAccountSnapshot {
  account: CloudAccountIdentitySnapshot
  features: CloudSoftwareFeatureAccessSnapshot
  /**
   * Cloud-managed providers visible to this account. Unauthorized providers are omitted.
   * `managedModel` remains during the rolling upgrade for older Cloud deployments.
   */
  managedModels?: readonly CloudManagedModelConfig[]
  managedModel?: CloudVelarManagedModelConfig
  updatedAt: string
  /** 仅供 Desktop 展示的连接状态；Cloud 响应本身不包含该字段。 */
  runtime?: CloudAccountRuntimeStatus
}

export interface CloudAccountRewardActivity {
  id: string
  kind: 'earned' | 'spent'
  credits: number
  label: string
  status: 'completed' | 'pending' | 'failed'
  createdAt: string
}

export interface CloudAccountRewardsSnapshot {
  referral: {
    code: string
    inviteUrl: string
    registeredCount: number
    rewardedCredits: number
    rewardCreditsPerRegistration: number
    maxRewardedInvites: number
    remainingRewardSlots: number
  }
  credits: {
    balance: number
    totalEarned: number
    totalUsed: number
    availableAfterServiceLaunch: true
    activity: readonly CloudAccountRewardActivity[]
  }
  updatedAt: string
}

export interface CloudAccountRuntimeStatus {
  connection: 'online' | 'offline-grace'
  endpoint?: string
  leaseExpiresAt?: string
  offlineActiveSecondsRemaining?: number
  revalidationRecommended?: boolean
}

export interface CloudOfflineAccountLeasePayload {
  schemaVersion: 1
  leaseId: string
  authorityId: 'velaros-account-v1'
  dataSourceId: string
  deploymentId: string
  accountId: string
  sessionFamilyId: string
  deviceId: string
  accountSnapshotDigest: string
  issuedAt: string
  revalidateAfterActiveSeconds: number
  maxOfflineActiveSeconds: number
  hardExpiresAt: string
}

export interface CloudSignedOfflineAccountLease {
  payload: CloudOfflineAccountLeasePayload
  attestation: {
    algorithm: 'ed25519'
    keyId: string
    publicKeySpki: string
    signature: string
  }
}

export interface CloudAccountRuntimeResponse {
  snapshot: CloudAccountSnapshot
  offlineLease: CloudSignedOfflineAccountLease
}

export interface CloudVelarManagedModelConfig {
  enabled: boolean
  access: 'admin-authorized'
  providerId: 'velaros'
  displayName: 'VelarOS'
  managed: true
  protocol: 'openai-chat-completions'
  endpointPath: '/v1/model'
  defaultModel: 'velaros/auto'
  routePolicy: CloudManagedModelRoutePolicy
  unavailableReason?: 'not-authorized' | 'disabled' | 'not-configured'
  models: ReadonlyArray<{
    id: 'velaros/auto'
    label: 'Velar Auto'
    task: 'auto'
  }>
}

export interface CloudVelarDevManagedModelConfig {
  enabled: boolean
  access: 'admin-authorized'
  providerId: 'velar-dev'
  displayName: 'Velar Dev'
  managed: true
  protocol: 'openai-chat-completions'
  endpointPath: '/v1/velar-dev'
  defaultModel?: string
  unavailableReason?: 'not-authorized' | 'disabled' | 'not-configured' | 'catalog-unavailable'
  models: ReadonlyArray<{
    /** Cloud 下发的不透明公开模型 ID。 */
    id: string
    label: string
    status: 'available' | 'not-configured'
    created?: number
    ownedBy?: string
    pricing?: {
      currency: 'USD'
      inputUsdPerMillion: number
      outputUsdPerMillion: number
      source: 'velar-dev-config'
      updatedAt: string
    }
  }>
  catalogUpdatedAt?: string
  catalogStale?: boolean
}

export type CloudManagedModelProviderId = 'velaros' | 'velar-dev'
export type CloudManagedModelConfig = CloudVelarManagedModelConfig | CloudVelarDevManagedModelConfig

export type CloudManagedModelTier = 'free' | 'lite' | 'balance' | 'pro' | 'extra'
export type CloudManagedModelUseCase = 'daily' | 'project' | 'browser'

export interface CloudManagedModelRoutePolicy {
  selectedTier: CloudManagedModelTier
  selectedModel?: string
  defaults?: Readonly<Partial<Record<CloudManagedModelUseCase, string>>>
  tiers: ReadonlyArray<{
    tier: CloudManagedModelTier
    displayName: string
    status: 'available' | 'disabled' | 'not-configured'
  }>
  models: ReadonlyArray<{
    id: string
    label: string
    rank: number
    useCases: readonly CloudManagedModelUseCase[]
    status: 'available' | 'disabled' | 'not-configured'
    upstreamName?: string
    description?: string
    contextLength?: number
    inputModalities?: readonly string[]
    outputModalities?: readonly string[]
    supportedParameters?: readonly string[]
    pricing?: {
      currency: 'USD'
      inputUsdPerMillion: number
      outputUsdPerMillion: number
      source: 'openrouter'
      updatedAt: string
    }
  }>
}

export interface CloudPasswordSession {
  account: {
    id: string
    displayName: string
    email: string
  }
  sessionFamilyId: string
  accessToken: string
  accessExpiresAt: string
  refreshToken: string
  refreshExpiresAt: string
}

export interface CloudGoogleDesktopStart {
  authorizationUrl: string
  attemptId: string
  exchangeToken: string
  expiresAt: string
  pollAfterMs: number
}

export type CloudGoogleDesktopSession =
  | {
      status: 'pending'
      retryAfterMs: number
      expiresAt: string
    }
  | {
      status: 'complete'
      session: CloudPasswordSession
    }

export interface CloudAccountSignInRequest {
  email: string
  password: string
}

export type CloudAccountGoogleSignInRequest = Record<string, never>

export interface CloudFeedbackEvidencePackageInput {
  name: string
  mediaType: 'application/zip'
  bytes: Uint8Array
}

export interface CloudFeedbackSubmission {
  message: string
  evidencePackage: CloudFeedbackEvidencePackageInput
  appVersion: string
  platform: string
}
