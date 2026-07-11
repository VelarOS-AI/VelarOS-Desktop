export interface CloudAccountIdentitySnapshot {
  id: string
  displayName: string
  email: string
  initials: string
}

export interface CloudSoftwareEntitlementSnapshot {
  offerLabel: string
  billingInterval: 'month' | 'year' | 'one-time' | 'none'
  accessKind:
    | 'subscription'
    | 'lifetime'
    | 'activation-code'
    | 'redeem-code'
    | 'admin-grant'
    | 'trial'
    | 'none'
  status: 'active' | 'canceling' | 'past-due' | 'expired' | 'none'
  renewsAt?: string
  validUntil?: string
  updatesUntil?: string
}

export interface CloudApiBalanceBucketSnapshot {
  remainingMicros: number
  limitMicros?: number
  resetsAt?: string
}

export interface CloudAccountSnapshot {
  account: CloudAccountIdentitySnapshot
  software: CloudSoftwareEntitlementSnapshot
  api: {
    currency: string
    included: CloudApiBalanceBucketSnapshot
    purchased: CloudApiBalanceBucketSnapshot
    promotional: CloudApiBalanceBucketSnapshot
    totalRemainingMicros: number
  }
  links: {
    manageSubscription: string
    topUpApiBalance: string
  }
  updatedAt: string
}

export interface CloudAccountBenefitsSnapshot {
  referral: {
    code: string
    inviteUrl: string
    registeredCount: number
    purchasedCount: number
    rewardedDays: number
    maxRewardedInvites: number
    remainingRewardSlots: number
    registrationRewardDays: number
    purchaseRewardDays: number
  }
  updatedAt: string
}

export interface CloudRedeemCodeResult {
  redeemed: true
  softwareDays: number
  modelCreditMicros: number
  softwareValidUntil?: string
}

export interface CloudPasswordSession {
  account: {
    id: string
    displayName: string
    email: string
  }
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

export interface CloudAccountRedeemRequest {
  code: string
}

export interface CloudFeedbackImageInput {
  name: string
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'
  bytes: Uint8Array
}

export interface CloudFeedbackSubmission {
  message: string
  images: CloudFeedbackImageInput[]
  appVersion?: string
  platform?: string
}
