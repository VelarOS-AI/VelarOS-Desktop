// People 页面只组合产品人员界面，存储和进程通信由 feature 持有。
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import { PeopleSurface } from '@/features/people/PeopleSurface'
import { useChatSessionList } from '@/hooks/chat/runtime/hooks/useChat'

export default function PeoplePage(): ReactElement {
  const navigate = useNavigate()
  const sessions = useChatSessionList()
  return (
    <PeopleSurface
      onOpenWork={(folderId, sessionId) => {
        sessions.selectSession(folderId, sessionId)
        void navigate('/chat')
      }}
    />
  )
}
