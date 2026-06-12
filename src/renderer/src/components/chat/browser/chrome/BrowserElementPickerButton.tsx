import { CursorClickIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import type { BrowserElementSelection } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import type { BrowserPageStageController } from '@hooks/chat/browser/useBrowserPageStage'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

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
  const title = stage.isPickingElement ? t('browser.finishPickingElement') : t('browser.pickElement')

  return (
    <IconButton
      label={title}
      title={title}
      size="icon"
      className={styles.browserElementPickerButton}
      disabled={(disabled && !stage.isPickingElement) || !stage.browserContext}
      aria-pressed={stage.isPickingElement}
      onClick={() => {
        void (async () => {
          const selection = stage.isPickingElement
            ? await stage.stopPickingElement()
            : await stage.pickElement({ onSelection: onPicked })
          if (selection) {
            onPicked(selection)
          }
        })()
      }}
    >
      <CursorClickIcon size={16} />
    </IconButton>
  )
}
