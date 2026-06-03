interface ChatConversationPaneLazyLoadPolicyInput {
  isLanding: boolean
  hasPreflightUserActionCard: boolean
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
