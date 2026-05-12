import { memo, useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import { MinusIcon, PlusIcon } from '@phosphor-icons/react'
import { IconButton } from '@/components/ui/buttons/IconButton'
import { Input, type InputProps } from '@/components/ui/forms/Input'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/NumberInput.module.css'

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
        className={StyleUtils.cn(styles.root, className)}
        data-slot="number-input"
        data-size={sizeKey}
      >
        <IconButton
          label={decrementLabel}
          variant="ghost"
          size="icon-sm"
          disabled={disabled || !canDecrement}
          className={StyleUtils.cn(styles.step, styles.stepMinus)}
          onClick={() => bump(-step)}
        >
          <MinusIcon size={16} weight="bold" />
        </IconButton>

        <Input
          {...inputProps}
          type="text"
          inputMode={inputMode ?? (integer ? 'numeric' : 'decimal')}
          autoComplete="off"
          spellCheck={false}
          size={size}
          disabled={disabled}
          className={styles.field}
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

        <IconButton
          label={incrementLabel}
          variant="ghost"
          size="icon-sm"
          disabled={disabled || !canIncrement}
          className={StyleUtils.cn(styles.step, styles.stepPlus)}
          onClick={() => bump(step)}
        >
          <PlusIcon size={16} weight="bold" />
        </IconButton>
      </div>
    )
  },
)

NumberInput.displayName = 'NumberInput'
