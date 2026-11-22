import { memo, type ReactElement } from 'react'

import styles from '@/styles/components/business/model/ModelSettingsStatusBlock.module.css'

interface ModelSettingsStatusBlockProps {
  errorMessage?: LooseOptional<string>
}

function ModelSettingsStatusBlockImpl({
  errorMessage,
}: ModelSettingsStatusBlockProps): ReactElement {
  return (
    <div className={styles.footer}>
      <div className={styles.feedback}>
        {!!errorMessage && (
          <div className={styles.feedbackError} role="alert">
            {errorMessage}
          </div>
        )}
      </div>
    </div>
  )
}

export const ModelSettingsStatusBlock = memo(ModelSettingsStatusBlockImpl)
ModelSettingsStatusBlock.displayName = 'ModelSettingsStatusBlock'
