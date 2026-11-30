import { type ReactElement, useEffect, useState } from 'react'

import type { TaskPlan } from '@velaros-ai/velaros/contracts'
import { Log } from '@velaros-ai/velaros/core'

import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

const log = Log.tag('ChatTaskPlan')

/** 只呈现当前会话已经持久化的计划。运行中更新，空闲时读取一次。 */
export function ChatTaskPlan({ sessionId }: { sessionId: string }): Nullable<ReactElement> {
  const { t } = useI18n()
  const [plan, setPlan] = useState<Nullable<TaskPlan>>(null)
  useEffect(() => {
    let revision = 0
    async function refresh(): Promise<void> {
      const request = ++revision
      try {
        const result = await rendererIpc.chat.getGoalLifecycle({ sessionId })
        if (request === revision && result.ok) setPlan(result.data.plan)
      } catch (error) {
        log.caught('Read task plan failed', error)
      }
    }
    const unsubscribe = rendererIpc.chat.onStreamEvent(({ sourceSessionId, event }) => {
      if (sourceSessionId !== sessionId) return
      if (event.type === 'end' || (event.type === 'state' && event.payload.kind === 'turn-start'))
        void refresh()
    })
    void refresh()
    return () => {
      revision++
      unsubscribe()
    }
  }, [sessionId])
  if (!plan?.steps.length) return null
  const statusLabel = {
    pending: t('chat.planPending'),
    in_progress: t('chat.planInProgress'),
    done: t('chat.planDone'),
    blocked: t('chat.planBlocked'),
  }
  return (
    <details open>
      <summary>{t('chat.planTitle')}</summary>
      <ol aria-live="polite">
        {plan.steps.map(({ title, status }, index) => (
          <li key={`${index}:${title}`}>
            {title} · {statusLabel[status]}
          </li>
        ))}
      </ol>
    </details>
  )
}
