import React, { memo, useEffect, useState } from 'react'
import { Input, type InputProps } from '@/components/ui/forms/Input'

function clampValue(value: number, min: number, max: number, integer: boolean): number {
  const normalized = integer ? Math.round(value) : value
  return Math.min(max, Math.max(min, normalized))
}

export interface NumberInputProps
  extends Omit<
    InputProps,
    'type' | 'value' | 'defaultValue' | 'min' | 'max' | 'step' | 'onChange'
  > {
  value: number
  min: number
  max: number
  step?: number
  integer?: boolean
  onChange: (value: number) => void
}

export const NumberInput = memo(
  ({
    value,
    min,
    max,
    step = 1,
    integer = true,
    onChange,
    onBlur,
    onKeyDown,
    inputMode,
    ...props
  }: NumberInputProps): React.ReactElement => {
    const [draft, setDraft] = useState(String(value))

    useEffect(() => {
      setDraft(String(value))
    }, [value])

    const commitValue = (raw: string): void => {
      if (raw.trim().isBlank) {
        setDraft(String(value))
        return
      }

      const parsed = Number(raw)
      if (!Number.isFinite(parsed)) {
        setDraft(String(value))
        return
      }

      const normalized = clampValue(parsed, min, max, integer)
      setDraft(String(normalized))

      if (normalized !== value) {
        onChange(normalized)
      }
    }

    return (
      <Input
        {...props}
        type="number"
        inputMode={inputMode ?? (integer ? 'numeric' : 'decimal')}
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(event) => {
          const nextDraft = event.target.value
          setDraft(nextDraft)

          if (nextDraft.trim().isBlank) {
            return
          }

          const parsed = Number(nextDraft)
          if (!Number.isFinite(parsed)) {
            return
          }

          const normalized = clampValue(parsed, min, max, integer)
          if (normalized !== value) {
            onChange(normalized)
          }
        }}
        onBlur={(event) => {
          commitValue(event.target.value)
          onBlur?.(event)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            commitValue((event.target as HTMLInputElement).value)
          }

          onKeyDown?.(event)
        }}
      />
    )
  }
)

NumberInput.displayName = 'NumberInput'
