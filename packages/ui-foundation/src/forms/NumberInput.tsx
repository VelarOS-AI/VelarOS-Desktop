import { memo, useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import { CaretDownIcon, CaretUpIcon } from '@phosphor-icons/react'
import { IconButton } from '@velaros/ui-foundation/buttons/IconButton'
import { Input, type InputProps } from '@velaros/ui-foundation/forms/Input'
import { cn } from '../lib/cn'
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
  /** Icon button `label` / `aria-label` for the decrement control */
  decrementLabel?: string
  /** Icon button `label` / `aria-label` for the increment control */
  incrementLabel?: string
}

export const NumberInput = memo(
  ({
    value,
    min,
    max,
    step = 1,
    integer = true,
    onChange,
    decrementLabel = 'Decrease value',
    incrementLabel = 'Increase value',
    onBlur,
    onKeyDown,
    inputMode,
    className,
    disabled,
    size = 'default',
    ...inputProps
  }: NumberInputProps): ReactElement => {
    const [draft, setDraft] = useState(String(value))

    useEffect(() => {
      setDraft(String(value))
    }, [value])

    const commitValue = useCallback(
      (raw: string): void => {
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
      },
      [integer, max, min, onChange, value],
    )

    const canDecrement = useMemo(
      () => clampValue(value - step, min, max, integer) !== value,
      [integer, max, min, step, value],
    )

    const canIncrement = useMemo(
      () => clampValue(value + step, min, max, integer) !== value,
      [integer, max, min, step, value],
    )

    const bump = useCallback(
      (delta: number): void => {
        const next = clampValue(value + delta, min, max, integer)
        if (next !== value) {
          onChange(next)
        }
      },
      [integer, max, min, onChange, value],
    )

    const sizeKey = size === 'sm' ? 'sm' : 'default'

    return (
      <div
        className={cn('velar-number-input', className)}
        data-slot="number-input"
        data-size={sizeKey}
      >
        <Input
          {...inputProps}
          type="text"
          inputMode={inputMode ?? (integer ? 'numeric' : 'decimal')}
          autoComplete="off"
          spellCheck={false}
          size={size}
          disabled={disabled}
          className={'velar-number-input-field'}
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

        <div className="velar-number-input-spin" role="group">
          <IconButton
            label={incrementLabel}
            variant="ghost"
            size="icon-sm"
            disabled={disabled || !canIncrement}
            className={cn('velar-number-input-step', 'velar-number-input-step-up')}
            onClick={() => bump(step)}
          >
            <CaretUpIcon size={14} weight="bold" />
          </IconButton>
          <IconButton
            label={decrementLabel}
            variant="ghost"
            size="icon-sm"
            disabled={disabled || !canDecrement}
            className={cn('velar-number-input-step', 'velar-number-input-step-down')}
            onClick={() => bump(-step)}
          >
            <CaretDownIcon size={14} weight="bold" />
          </IconButton>
        </div>
      </div>
    )
  },
)

NumberInput.displayName = 'NumberInput'
