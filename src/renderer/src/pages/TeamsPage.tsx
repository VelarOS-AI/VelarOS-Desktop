// 团队路由统一组合成员管理与人才简历浏览。
import type { ReactElement } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { PeopleSurface } from '@/features/people/PeopleSurface'
import { useChatAppShell } from '@/hooks/chat/runtime/hooks/useChat'

import { PagePathById } from './registry/pageRegistry'

export default function TeamsPage(): ReactElement {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { session, actions } = useChatAppShell()
  const bindTo = params.get('bindTo')
  const bindToSession =
    bindTo && bindTo === session.currentSessionId
      ? (personId: string): void => {
          if (actions.setSessionPersonId(personId, bindTo)) {
            void navigate(PagePathById.chat, { replace: true })
          }
        }
      : undefined

  const startConversation = (personId: string): void => {
    actions.startNewChat({ personId })
    void navigate(PagePathById.chat)
  }

  return <PeopleSurface onStartConversation={startConversation} onBindToSession={bindToSession} />
}
