import { memo, type ReactElement } from 'react'

import styles from '@/styles/components/business/model/ModelSettingsStatusBlock.module.css'

interface ModelSettingsSaveState {
  status: 'idle' | 'saving' | 'saved'
  message?: LooseOptional<string>
}

interface ModelSettingsStatusBlockProps {
  compatibilityNote?: string
  saveState: ModelSettingsSaveState
  errorMessage?: LooseOptional<string>
}

function ModelSettingsStatusBlockImpl({
  compatibilityNote,
  saveState,
  errorMessage,
}: ModelSettingsStatusBlockProps): ReactElement {
  return (
    <>
      {!!compatibilityNote && <p className={styles.note}>{compatibilityNote}</p>}

      <div className={styles.footer}>
        <div className={styles.feedback}>
          {saveState.status === 'saving' && (
            <div className={styles.feedbackSaving}>{saveState.message}</div>
          )}
          {!!errorMessage && <div className={styles.feedbackError}>{errorMessage}</div>}
        </div>
      </div>
    </>
  )
}

export const ModelSettingsStatusBlock = memo(ModelSettingsStatusBlockImpl)
ModelSettingsStatusBlock.displayName = 'ModelSettingsStatusBlock'
