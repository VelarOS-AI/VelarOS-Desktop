import { memo, type ReactElement } from 'react'
import type { SystemDefaultEditorId } from '@velaros-ai/system-tools/contracts'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { SettingsRow } from '@velaros-ai/ui/product/layout/Settings'

import styles from '@/styles/components/business/system/DefaultEditorSelectRow.module.css'

export interface DefaultEditorSelectOption {
  value: SystemDefaultEditorId
  label: string
  iconDataUrl?: LooseOptional<string>
}

export interface DefaultEditorSelectRowProps {
  title: string
  description: string
  value: SystemDefaultEditorId
  options: DefaultEditorSelectOption[]
  onChange: (value: SystemDefaultEditorId) => void
}

function renderEditorIcon(option: DefaultEditorSelectOption): ReactElement | undefined {
  if (!option.iconDataUrl) return undefined

  return <img className={styles.icon} src={option.iconDataUrl} alt="" title={option.label} />
}

function DefaultEditorSelectRowImpl({
  title,
  description,
  value,
  options,
  onChange,
}: DefaultEditorSelectRowProps): ReactElement {
  return (
    <SettingsRow data-business-default-editor-select-row title={title} description={description}>
      <Select<SystemDefaultEditorId>
        className={styles.selectControl}
        size="xs"
        value={value}
        options={options.map((option) => ({
          ...option,
          icon: renderEditorIcon(option),
        }))}
        onChange={onChange}
      />
    </SettingsRow>
  )
}

export const DefaultEditorSelectRow = memo(DefaultEditorSelectRowImpl)
DefaultEditorSelectRow.displayName = 'DefaultEditorSelectRow'
