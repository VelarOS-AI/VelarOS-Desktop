export type SoftwareBillingInterval = 'month' | 'year' | 'one-time'

export type SoftwareAccessKind = 'subscription' | 'lifetime' | 'activation-code'

export type SoftwareAccessStatus = 'active' | 'canceling' | 'past-due' | 'expired'

export interface CloudAccountIdentity {
  readonly id: string
  readonly displayName: string
  readonly email: string
  readonly initials: string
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
  readonly api: ApiBalanceSnapshot
  readonly links: CloudAccountLinks
  readonly updatedAt: string
}

export type CloudAccountState =
  | { readonly status: 'loading' }
  | { readonly status: 'signed-out' }
  | {
      readonly status: 'ready'
      readonly snapshot: CloudAccountSnapshot
      readonly isPreview: boolean
    }
  | { readonly status: 'error' }

export interface CloudAccountBridge {
  getSnapshot(): Promise<CloudAccountSnapshot>
  signOut(): Promise<void>
}

export const CloudAccountPreviewQueryKey = 'accountPreview'

export const CloudAccountPreviewSnapshot: CloudAccountSnapshot = {
  account: {
    id: 'preview-account',
    displayName: 'VelarOS User',
    email: 'user@example.com',
    initials: 'VU',
  },
  software: {
    offerLabel: 'VelarOS Cloud',
    billingInterval: 'year',
    accessKind: 'subscription',
    status: 'active',
    renewsAt: '2027-07-11T00:00:00.000Z',
    updatesUntil: '2027-07-11T00:00:00.000Z',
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
    manageSubscription: 'https://velaros.app/account/subscription',
    topUpApiBalance: 'https://velaros.app/account/api-balance',
  },
  updatedAt: '2026-07-11T08:00:00.000Z',
}

export function formatAccountCurrency(locale: string, currency: string, micros: number): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(micros / 1_000_000)
}

export function formatAccountDate(locale: string, value: string): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(value))
}

export function getIncludedUsagePercent(included: ApiBalanceBucket): number {
  const limit = included.limitMicros ?? 0
  if (limit <= 0) return 0
  const used = Math.max(0, limit - included.remainingMicros)
  return Math.min(100, Math.round((used / limit) * 100))
}

export function isTrustedVelarOSAccountUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return (
    url.protocol === 'https:' &&
    (url.hostname === 'velaros.app' || url.hostname.endsWith('.velaros.app'))
  )
}

export function openVelarOSAccountUrl(value: string): void {
  if (!isTrustedVelarOSAccountUrl(value)) return
  window.open(value, '_blank', 'noopener,noreferrer')
}
