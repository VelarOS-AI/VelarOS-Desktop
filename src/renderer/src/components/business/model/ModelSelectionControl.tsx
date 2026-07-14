import { memo, type ReactElement } from 'react'

import { type SelectOption,type SelectProps } from '@velaros/ui/primitives/forms/Select'
import { Select } from '@velaros/ui/primitives/forms/Select'

export type ModelSelectionOption = SelectOption<string>

export interface ModelSelectionControlProps {
  label: string
  value?: string
  options: ModelSelectionOption[]
  disabled?: boolean
  className?: string
  variant?: SelectProps<string>['variant']
  size?: SelectProps<string>['size']
  onChange: (model: string) => void
}

function ModelSelectionControlImpl({
  label,
  value,
  options,
  disabled = false,
  className,
  variant = 'default',
  size = 'sm',
  onChange,
}: ModelSelectionControlProps): ReactElement {
  return (
    <Select
      className={className}
      variant={variant}
      size={size}
      placeholder={label}
      value={value || undefined}
      options={options}
      disabled={disabled}
      onChange={onChange}
    />
  )
}

export const ModelSelectionControl = memo(ModelSelectionControlImpl)
ModelSelectionControl.displayName = 'ModelSelectionControl'
