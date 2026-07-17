import type { UserActionCard } from './tool';
export type CloudWebsitePageTarget = 'register' | 'pricing';
export type CloudAccountPageTarget = 'manageSubscription' | 'topUpApiBalance';
export interface CloudAccountIdentitySnapshot {
    id: string;
    displayName: string;
    email: string;
    initials: string;
    market?: 'cn' | 'en';
    registeredAt?: string;
    official?: boolean;
    administrator?: boolean;
}
export interface CloudSoftwareEntitlementSnapshot {
    offerLabel: string;
    billingInterval: 'month' | 'year' | 'one-time' | 'none';
    accessKind: 'subscription' | 'fixed-term' | 'lifetime' | 'activation-code' | 'redeem-code' | 'admin-grant' | 'trial' | 'none';
    status: 'active' | 'canceling' | 'past-due' | 'expired' | 'none';
    renewsAt?: string;
    validUntil?: string;
    updatesUntil?: string;
}
export interface CloudSoftwareFeatureAccessSnapshot {
    workbenchEditor: boolean;
    pluginMarketplace: boolean;
    experimentalFeatures: boolean;
}
export interface CloudApiBalanceBucketSnapshot {
    remainingMicros: number;
    limitMicros?: number;
    resetsAt?: string;
}
export interface CloudAccountCampaignSnapshot {
    market: 'cn' | 'en';
    phase: 'free-access' | 'promotional-pricing' | 'standard-pricing';
    freeAccessEndsAt?: string;
    promotionalPricingStartsAt?: string;
    promotionalPricingEndsAt?: string;
}
export interface CloudAccountSnapshot {
    account: CloudAccountIdentitySnapshot;
    software: CloudSoftwareEntitlementSnapshot;
    campaign?: CloudAccountCampaignSnapshot;
    features: CloudSoftwareFeatureAccessSnapshot;
    api: {
        currency: string;
        included: CloudApiBalanceBucketSnapshot;
        purchased: CloudApiBalanceBucketSnapshot;
        promotional: CloudApiBalanceBucketSnapshot;
        totalRemainingMicros: number;
    };
    links: {
        manageSubscription: string;
        topUpApiBalance: string;
    };
    managedModel?: CloudManagedModelConfig;
    updatedAt: string;
    /** 仅供 Desktop 展示的连接状态；Cloud 响应本身不包含该字段。 */
    runtime?: CloudAccountRuntimeStatus;
}
export interface CloudOfficialPluginUnlock {
    algorithm: 'aes-256-gcm';
    keyId: string;
    keyBase64: string;
}
export interface CloudAccountRuntimeStatus {
    connection: 'online' | 'offline-grace';
    endpoint?: string;
    leaseExpiresAt?: string;
    offlineActiveSecondsRemaining?: number;
    revalidationRecommended?: boolean;
}
export interface CloudOfflineAccountLeasePayload {
    schemaVersion: 1;
    leaseId: string;
    authorityId: 'velaros-account-v1';
    dataSourceId: string;
    deploymentId: string;
    accountId: string;
    sessionFamilyId: string;
    deviceId: string;
    accountSnapshotDigest: string;
    issuedAt: string;
    revalidateAfterActiveSeconds: number;
    maxOfflineActiveSeconds: number;
    hardExpiresAt: string;
}
export interface CloudSignedOfflineAccountLease {
    payload: CloudOfflineAccountLeasePayload;
    attestation: {
        algorithm: 'ed25519';
        keyId: string;
        publicKeySpki: string;
        signature: string;
    };
}
export interface CloudAccountRuntimeResponse {
    snapshot: CloudAccountSnapshot;
    offlineLease: CloudSignedOfflineAccountLease;
}
export interface CloudManagedModelConfig {
    enabled: boolean;
    providerId: 'velar';
    displayName: 'Velar';
    managed: true;
    protocol: 'openai-chat-completions';
    endpointPath: '/v1/model';
    defaultModel: 'velar/auto';
    routePolicy: CloudManagedModelRoutePolicy;
    models: ReadonlyArray<{
        id: string;
        label: string;
        task: 'auto' | 'chat' | 'coding' | 'browser' | 'vision' | 'background' | 'fast' | 'embedding';
    }>;
}
export type CloudManagedModelTier = 'free' | 'lite' | 'balance' | 'pro' | 'extra';
export interface CloudManagedModelRoutePolicy {
    selectedTier: CloudManagedModelTier;
    tiers: ReadonlyArray<{
        tier: CloudManagedModelTier;
        displayName: string;
        status: 'available' | 'disabled' | 'not-configured';
        billing: 'monthly-request-quota' | 'velar-credits';
        quota?: {
            periodKey: string;
            used: number;
            limit: number;
            remaining: number;
            resetsAt: string;
        };
    }>;
}
export interface CloudAccountBenefitsSnapshot {
    referral: {
        code: string;
        inviteUrl: string;
        registeredCount: number;
        purchasedCount: number;
        rewardedDays: number;
        maxRewardedInvites: number;
        remainingRewardSlots: number;
        registrationRewardDays: number;
        purchaseRewardDays: number;
    };
    updatedAt: string;
}
export interface CloudRedeemCodeResult {
    redeemed: true;
    softwareDays: number;
    modelCreditMicros: number;
    softwareValidUntil?: string;
}
export interface CloudPasswordSession {
    account: {
        id: string;
        displayName: string;
        email: string;
    };
    /** 当前 Cloud 会话会返回该字段；旧版加密会话需刷新后才会补齐。 */
    sessionFamilyId?: string;
    accessToken: string;
    accessExpiresAt: string;
    refreshToken: string;
    refreshExpiresAt: string;
}
export interface CloudGoogleDesktopStart {
    authorizationUrl: string;
    attemptId: string;
    exchangeToken: string;
    expiresAt: string;
    pollAfterMs: number;
}
export type CloudGoogleDesktopSession = {
    status: 'pending';
    retryAfterMs: number;
    expiresAt: string;
} | {
    status: 'complete';
    session: CloudPasswordSession;
};
export interface CloudAccountSignInRequest {
    email: string;
    password: string;
    /** 抢占登录：把当前持有离线座位的设备下线后在本机登录。 */
    takeover?: boolean;
}
export interface CloudAccountGoogleSignInRequest {
    takeover?: boolean;
}
/** DESKTOP_OFFLINE_SEAT_OCCUPIED 错误 details 里的占用设备信息。 */
export interface CloudSeatOccupiedDeviceInfo {
    deviceName?: string;
    platform?: string;
    lastSeenAt?: string;
}
export interface CloudAccountRedeemRequest {
    code: string;
}
export interface CloudFeedbackImageInput {
    name: string;
    mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
    bytes: Uint8Array;
}
export interface CloudFeedbackSubmission {
    message: string;
    images: CloudFeedbackImageInput[];
    appVersion?: string;
    platform?: string;
}
export interface CloudSupportConversationMessage {
    role: 'user' | 'assistant';
    content: string;
}
export interface CloudSupportChatRequest {
    message: string;
    history?: CloudSupportConversationMessage[];
    locale?: string;
    appVersion?: string;
    platform?: string;
}
export interface CloudSupportChatResponse {
    answer: string;
    outcome: 'answered' | 'blocked' | 'out_of_scope' | 'developer_email_sent' | 'developer_email_not_sent';
    feedbackId?: string;
    interaction?: {
        tool: 'ask_user' | 'show_user_action_cards';
        cards: UserActionCard[];
    };
    sources: Array<{
        id: string;
        title: string;
    }>;
    quota: {
        used: number;
        limit: number;
        remaining: number;
        resetsAt: string;
    };
}
export interface CloudModelBillingQuery {
    provider?: string;
    cursor?: string;
    limit?: number;
}
export interface CloudModelUsageLineItem {
    id: string;
    createdAt: string;
    status: 'reserved' | 'streaming' | 'settled' | 'needs-reconcile' | 'canceled' | 'failed';
    task?: string;
    creditsUsed: number;
}
export interface CloudModelBillingSummary {
    balanceCredits: number;
    totalPurchasedCredits: number;
    totalPaidMinorUnits: number;
    totalPaidByCurrency: Array<{
        currency: 'USD' | 'CNY';
        minorUnits: number;
    }>;
    totalCreditsUsed: number;
    topUpOffers: Array<{
        offerVersionId: string;
        label: string;
        includedCredits: number;
    }>;
    topUps: Array<{
        id: string;
        offerVersionId: string;
        paidMinorUnits: number;
        creditedCredits: number;
        currency: 'USD' | 'CNY';
        completedAt: string;
        invoiceNumber?: string;
    }>;
    usage: CloudModelUsageLineItem[];
    nextCursor?: string;
    billingPortalUrl?: string;
}
//# sourceMappingURL=cloudAccount.d.ts.map
