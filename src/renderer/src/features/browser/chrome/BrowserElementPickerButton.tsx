import { type ReactElement, useEffect, useRef } from 'react'
import { CursorClickIcon } from '@phosphor-icons/react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import type { BrowserElementSelection } from '@velaros-ai/velaros/browser/contracts'

import { useMemoizedFn, useTimerScope } from '@/hooks/generic'
import { useI18n } from '@/i18n'
import {
  dispatchOnboardingBrowserElementPickerFinished,
  OnboardingStopBrowserElementPickerEventName,
} from '@/utils/onboarding/onboardingInteractionEvents'

import type { BrowserPageStageController } from '../hooks/useBrowserPageStage'

import styles from '../browserComposerButton.module.css'

interface BrowserElementPickerButtonProps {
  stage: BrowserPageStageController
  disabled?: boolean
  onPicked: (selection: BrowserElementSelection) => void
}

export function BrowserElementPickerButton({
  stage,
  disabled = false,
  onPicked,
}: BrowserElementPickerButtonProps): ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('BrowserElementPickerButton')
  const title = stage.isPickingElement
    ? t('browser.finishPickingElement')
    : t('browser.pickElement')
  const deliveredSelectionIdsRef = useRef(new Set<string>())

  const deliverSelection = useMemoizedFn((selection: BrowserElementSelection): void => {
    if (deliveredSelectionIdsRef.current.has(selection.id)) return
    deliveredSelectionIdsRef.current.add(selection.id)
    onPicked(selection)
  })
  const notifyPickerFinished = useMemoizedFn((): void => {
    // 首次点击由 anchor-click 先切到实操步骤；延后一拍再发完成事件，
    // 即使 webview 尚未就绪并立即返回，也不会让事件早于下一步的订阅。
    // 选取途中按钮已卸载则不再补发：计时作用域随卸载释放。
    if (timers.isDisposed) return
    timers.after(0, dispatchOnboardingBrowserElementPickerFinished)
  })

  useEffect(() => {
    const stopPicking = (): void => {
      void stage.stopPickingElement().then((selection) => {
        if (selection) deliverSelection(selection)
        notifyPickerFinished()
      })
    }

    window.addEventListener(OnboardingStopBrowserElementPickerEventName, stopPicking)
    return () =>
      window.removeEventListener(OnboardingStopBrowserElementPickerEventName, stopPicking)
  }, [stage, deliverSelection, notifyPickerFinished])

  return (
    <IconButton
      data-tour-id="browser-element-picker-button"
      label={title}
      title={title}
      size="icon"
      className={styles.browserElementPickerButton}
      disabled={(disabled && !stage.isPickingElement) || !stage.browserContext}
      aria-pressed={stage.isPickingElement}
      onClick={() => {
        void (async () => {
          if (!stage.isPickingElement) deliveredSelectionIdsRef.current.clear()

          const selection = stage.isPickingElement
            ? await stage.stopPickingElement()
            : await stage.pickElement({ onSelection: deliverSelection })
          if (selection) deliverSelection(selection)
          notifyPickerFinished()
        })()
      }}
    >
      <CursorClickIcon size={16} />
    </IconButton>
  )
}
