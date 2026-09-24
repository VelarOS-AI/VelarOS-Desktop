import { FloppyDiskIcon } from '@phosphor-icons/react'
import type { BrowserElementSelection } from '@velaros-ai/velaros/browser/contracts'
import { Log } from '@velaros-ai/core'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import type { ReactElement } from 'react'

import { useMemoizedFn } from '@hooks/generic'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '../../../../styles/components/chat/browser/browserComposerButton.module.css'

interface BrowserSaveRecipeStepButtonProps {
  sessionId: string
  selection: Nullable<BrowserElementSelection>
  disabled?: boolean
  onSaved?: (recipePath: string) => void
}

export function BrowserSaveRecipeStepButton({
  sessionId,
  selection,
  disabled = false,
  onSaved,
}: BrowserSaveRecipeStepButtonProps): Nullable<ReactElement> {
  const { t } = useI18n()

  const handleSave = useMemoizedFn(async (): Promise<void> => {
    if (!selection) return

    const result = await rendererIpc.browser.saveBrowserRecipeStepFromSelection(sessionId, {
      selection,
    })

    if (!result.ok) {
      Log.tag('BrowserSaveRecipeStepButton').warn(t('browser.saveRecipeStepFailed'), {
        error: result.error.message,
      })
      return
    }

    onSaved?.(result.data.recipePath)
  })

  if (!selection) return null

  return (
    <IconButton
      label={t('browser.saveRecipeStep')}
      title={t('browser.saveRecipeStep')}
      size="icon"
      className={styles.browserElementPickerButton}
      disabled={disabled}
      onClick={() => void handleSave()}
    >
      <FloppyDiskIcon size={16} />
    </IconButton>
  )
}
