import { lazy, Suspense } from 'react'
import { ChatCircleTextIcon } from '@phosphor-icons/react'

import { definePage } from './pageTypes'

const LazyChatPage = lazy(async () => {
  const module = await import('./ChatPage')
  return { default: module.ChatPage }
})

export default definePage({
  id: 'chat',
  path: '/chat',
  labelKey: 'common.chat',
  icon: ChatCircleTextIcon,
  order: 0,
  showInSidebar: true,
  sessionKind: 'chat',
  render: ({ chat }) => (
    <Suspense fallback={null}>
      <LazyChatPage
        key={chat.conversationVersion}
        onOpenSettingsLocation={chat.onOpenSettingsLocation}
        onBrowserLayoutActiveChange={chat.onBrowserLayoutActiveChange}
        debugOpen={chat.debugOpen}
        onDebugOpenChange={chat.onDebugOpenChange}
      />
    </Suspense>
  ),
})
