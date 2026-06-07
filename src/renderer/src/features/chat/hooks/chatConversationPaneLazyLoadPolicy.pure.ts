interface ChatConversationPaneLazyLoadPolicyInput {
  isLanding: boolean
  hasPreflightUserActionCard: boolean
}

interface ChatConversationPanePreloadTiming {
  waitForStartupIntro: boolean
  postStartupStableDelayMs: number
  fallbackDelayMs: number
  idleTimeoutMs: number
}

export function shouldMountChatConversationPaneLoader({
  isLanding,
  hasPreflightUserActionCard,
}: ChatConversationPaneLazyLoadPolicyInput): boolean {
  return !isLanding || hasPreflightUserActionCard
}

export function shouldScheduleChatConversationPanePreload({
  isLanding,
  hasPreflightUserActionCard,
}: ChatConversationPaneLazyLoadPolicyInput): boolean {
  return isLanding && !hasPreflightUserActionCard
}

export function resolveChatConversationPanePreloadTiming(): ChatConversationPanePreloadTiming {
  return {
    waitForStartupIntro: true,
    postStartupStableDelayMs: 1_200,
    fallbackDelayMs: 1_600,
    idleTimeoutMs: 3_000,
  }
}
