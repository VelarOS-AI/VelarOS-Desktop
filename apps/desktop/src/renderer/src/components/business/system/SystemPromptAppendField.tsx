import { memo, type ReactElement } from 'react'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { SettingsRow } from '@velaros-ai/ui/product/layout/Settings'

import styles from '@/styles/components/business/system/SystemPromptAppendField.module.css'

export interface SystemPromptAppendFieldProps {
  title: string
  description: string
  value: string
  placeholder: string
  rows?: number
  onChange: (value: string) => void
}

function SystemPromptAppendFieldImpl({
  title,
  description,
  value,
  placeholder,
  rows = 2,
  onChange,
}: SystemPromptAppendFieldProps): ReactElement {
  return (
    <SettingsRow
      data-business-system-prompt-append-field
      title={title}
      description={description}
      className={styles.row}
    >
      <Textarea
        size="sm"
        className={styles.textarea}
        value={value}
        rows={rows}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
    </SettingsRow>
  )
}

export const SystemPromptAppendField = memo(SystemPromptAppendFieldImpl)
SystemPromptAppendField.displayName = 'SystemPromptAppendField'
