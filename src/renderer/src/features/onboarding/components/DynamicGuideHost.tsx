/**
 * AI 动态引导宿主：订阅主进程 guide_op 推送（show/hide），并渲染
 * dynamicGuideStore 中的气泡。用户应答经
 * Onboarding_GuideResult 投回主进程中继（guide_op wait_result 在那里挂起等待）；
 * 确认回执只影响本次应答的气泡。挂在 MainApp（主窗口专属）。
 */
import { type ReactElement, useEffect } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'

import {
  dynamicGuideStore,
  hideDynamicGuideBubble,
  showDynamicGuideBubble,
  useDynamicGuideStore,
} from '../model/dynamicGuideStore'

import { type DynamicGuideAnswer, DynamicGuideOverlay } from './DynamicGuideOverlay'

const log = Log.tag('DynamicGuideHost')

export function DynamicGuideHost(): Nullable<ReactElement> {
  const active = useDynamicGuideStore((state) => state.active)
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()

  useEffect(
    () =>
      rendererIpc.hooks.onGuideCommand((event) => {
        if (event.kind === 'show') {
          showDynamicGuideBubble(event.bubbleId, event.bubble)
          return
        }
        hideDynamicGuideBubble()
      }),
    []
  )

  if (!active) return null

  const submitAnswer = async (answer: DynamicGuideAnswer): Promise<void> => {
    if (dynamicGuideStore.getState().active !== active) return

    try {
      const accepted = Result.unwrap(
        await rendererIpc.hooks.submitGuideResult({
          bubbleId: active.bubbleId,
          kind: answer.kind,
          optionId: answer.optionId,
          text: answer.text,
        })
      )
      if (dynamicGuideStore.getState().active !== active) return

      hideDynamicGuideBubble()
      if (!accepted)
        messageLatest.current.warning({ title: tLatest.current('tour.guideAnswerExpired') })
    } catch (error) {
      log.caught('Submit guide response failed', error, {
        bubbleId: active.bubbleId,
        kind: answer.kind,
      })
      if (dynamicGuideStore.getState().active !== active) return

      messageLatest.current.error({
        title: tLatest.current('tour.guideAnswerFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    }
  }

  return (
    <DynamicGuideOverlay
      key={active.bubbleId}
      bubbleId={active.bubbleId}
      bubble={active.bubble}
      onAnswer={submitAnswer}
    />
  )
}
