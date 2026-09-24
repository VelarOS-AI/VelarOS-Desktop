import type { ReactElement, ReactNode } from 'react'

import { BrowserChatPopoutWindowFrameName } from '@shared/constants/windows'
import { ChatPopoutWindow } from '@/features/chat/surfaces/ChatPopoutWindow'

interface BrowserChatPopoutWindowProps {
  title: string
  children: ReactNode
  onClose: () => void
}

export function BrowserChatPopoutWindow({
  title,
  children,
  onClose,
}: BrowserChatPopoutWindowProps): ReactElement {
  return (
    <ChatPopoutWindow title={title} windowName={BrowserChatPopoutWindowFrameName} onClose={onClose}>
      {children}
    </ChatPopoutWindow>
  )
}
