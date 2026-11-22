// 团队路由统一组合成员管理与人才简历浏览。
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import { PeopleSurface } from '@/features/people/PeopleSurface'
import { useChatAppShell } from '@/hooks/chat/runtime/hooks/useChat'

import { PagePathById } from './registry/pageRegistry'

export default function TeamsPage(): ReactElement {
  const navigate = useNavigate()
  const { actions } = useChatAppShell()

  const startConversation = (personId: string): void => {
    actions.startNewChat({ personId })
    void navigate(PagePathById.chat)
  }

  return <PeopleSurface onStartConversation={startConversation} />
}
