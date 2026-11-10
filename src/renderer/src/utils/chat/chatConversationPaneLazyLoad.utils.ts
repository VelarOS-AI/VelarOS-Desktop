interface ChatConversationPaneLazyLoadPolicyInput {
  isLanding: boolean
  hasPreflightUserActionCard: boolean
}

interface ChatConversationPanePreloadTiming {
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
    postStartupStableDelayMs: 120,
    fallbackDelayMs: 400,
    idleTimeoutMs: 800,
  }
}
