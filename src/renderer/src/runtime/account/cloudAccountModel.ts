import type { ModelPricingCatalog } from '@velaros-ai/model/contracts'

import type {
  CloudAccountPageTarget,
  CloudManagedModelRoutePolicy,
  CloudManagedModelTier,
  CloudWebsitePageTarget,
} from '@velaros/ipc'

interface CloudAccountIdentity {
  readonly id: string
  readonly displayName: string
  readonly email: string
  readonly initials: string
  readonly market?: 'cn' | 'en'
  readonly registeredAt?: string
  readonly official?: boolean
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
  readonly managedModel?: ManagedModelConfig
  readonly updatedAt: string
}

export interface ManagedModelConfig {
  readonly enabled: boolean
  readonly access: 'admin-authorized'
  readonly providerId: 'velar'
  readonly displayName: 'Velar'
  readonly managed: true
  readonly protocol: 'openai-chat-completions'
  readonly endpointPath: '/v1/model'
  readonly defaultModel: 'velar/auto'
  readonly routePolicy: CloudManagedModelRoutePolicy
  readonly unavailableReason?: 'not-authorized' | 'disabled' | 'not-configured'
  readonly models: ReadonlyArray<{
    readonly id: 'velar/auto'
    readonly label: 'Velar Auto'
    readonly task: 'auto'
  }>
}

export type ManagedModelTier = CloudManagedModelTier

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
  getPublicModelCostCatalog(): Promise<ModelPricingCatalog>
  updateManagedModelTier(tier: CloudManagedModelTier): Promise<ManagedModelConfig>
  signOut(): Promise<void>
  submitFeedback(input: FeedbackSubmission): Promise<{ readonly id: string }>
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
    registeredAt: '2026-08-15T00:00:00.000Z',
  },
  features: StandardCloudFeatureAccess,
  updatedAt: '2026-08-15T00:00:00.000Z',
}

/** Velar 模型服务的授权真值只来自 Cloud 返回的托管模型配置。 */
export function isVelarModelServiceAuthorized(snapshot: CloudAccountSnapshot): boolean {
  return (
    snapshot.managedModel?.enabled === true ||
    snapshot.managedModel?.unavailableReason === 'disabled' ||
    snapshot.managedModel?.unavailableReason === 'not-configured'
  )
}

export function formatAccountDate(locale: string, value: string): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(value))
}
