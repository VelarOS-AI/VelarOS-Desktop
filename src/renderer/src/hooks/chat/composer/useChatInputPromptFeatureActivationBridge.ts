import type { RefObject } from 'react'

import type { ChatPromptFeatureId } from '@velaros/core/types'

import { useEventListener, useMemoizedFn } from '@hooks/generic'
import { canClaimChatDraftInsertion } from '@utils/chat/chatDraftInsertion.utils'
import {
  ActivateChatPromptFeatureEventName,
  claimChatPromptFeatureActivation,
} from '@utils/chat/chatPromptFeatureActivation.utils'

export function useChatInputPromptFeatureActivationBridge(
  textareaRef: RefObject<Nullable<HTMLTextAreaElement>>,
  selectedPromptFeatures: ReadonlySet<ChatPromptFeatureId>,
  updatePromptFeature: (feature: ChatPromptFeatureId, enabled: boolean) => void
): void {
  const handleActivation = useMemoizedFn((event: Event): void => {
    if (!canClaimChatDraftInsertion(textareaRef.current)) return

    const feature = claimChatPromptFeatureActivation(event)
    if (!feature || selectedPromptFeatures.has(feature)) return

    updatePromptFeature(feature, true)
  })

  useEventListener(ActivateChatPromptFeatureEventName, handleActivation)
}
