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
    // 长文本的正解是**换行占满**，不是把右侧控件槽加宽：附加提示词此前挤在 212px 的槽里
    // 只有两三行高，是整个设置页最难用的一处。`block` 档让它掉到标题下方整宽。
    <SettingsRow
      data-business-system-prompt-append-field
      title={title}
      description={description}
      control="block"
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
