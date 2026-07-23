/**
 * AI 动态引导宿主：订阅主进程 guide_op 推送（show/hide），并渲染
 * dynamicGuideStore 中的远端或本地说明气泡。远端气泡的应答经
 * Onboarding_GuideResult 投回主进程中继（guide_op wait_result 在那里挂起等待）；
 * 本地说明气泡只在 renderer 内关闭。挂在 MainApp（主窗口专属）。
 */
import { type ReactElement, useEffect } from 'react'

import { rendererIpc } from '@/ipc'

import {
  hideDynamicGuideBubble,
  showDynamicGuideBubble,
  useDynamicGuideStore,
} from '../model/dynamicGuideStore'

import { type DynamicGuideAnswer, DynamicGuideOverlay } from './DynamicGuideOverlay'

export function DynamicGuideHost(): Nullable<ReactElement> {
  const active = useDynamicGuideStore((state) => state.active)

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

  const submitAnswer = (answer: DynamicGuideAnswer): void => {
    // 应答即收起；远端编排器要继续会 show 下一个气泡，避免旧气泡挡住后续操作。
    hideDynamicGuideBubble()
    if (!active.reportAnswer) return
    void rendererIpc.hooks.submitGuideResult({
      bubbleId: active.bubbleId,
      kind: answer.kind,
      optionId: answer.optionId,
      text: answer.text,
    })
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
