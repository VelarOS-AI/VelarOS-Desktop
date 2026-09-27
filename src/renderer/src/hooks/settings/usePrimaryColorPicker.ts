import { useCallback, useState } from 'react'

import { normalizePrimaryColor } from '@/utils/style/primaryColorTheme'

interface UsePrimaryColorPickerInput {
  value: string
  onChange: (value: string) => void
}

interface UsePrimaryColorPickerReturn {
  open: boolean
  setOpen: (open: boolean) => void
  color: string
  handleColorChange: (nextColor: string) => void
}

export function usePrimaryColorPicker({
  value,
  onChange,
}: UsePrimaryColorPickerInput): UsePrimaryColorPickerReturn {
  const [open, setOpen] = useState(false)
  const color = normalizePrimaryColor(value)
  const handleColorChange = useCallback(
    (nextColor: string): void => {
      onChange(normalizePrimaryColor(nextColor))
    },
    [onChange]
  )

  return {
    open,
    setOpen,
    color,
    handleColorChange,
  }
}
