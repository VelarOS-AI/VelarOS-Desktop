import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle'
import { XCircleIcon } from '@phosphor-icons/react/dist/csr/XCircle'
import type { ReactElement } from 'react'

import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'

import styles from '@/styles/components/business/model/ModelApiKeyField.module.css'

const cx = StyleUtils.bindCx(styles)

interface ModelApiKeyFieldProps {
  label: string
  placeholder?: string
  value: string
  disabled?: boolean
  maxLength?: number
  status?: {
    isValid: boolean
    label: string
  }
  action: {
    label: string
    disabled: boolean
    variant: 'outline' | 'secondary'
    onClick: () => void
  }
  onChange: (value: string) => void
  onBlur?: () => void
}

/** 模型设置中的密钥输入框与同行操作。 */
export function ModelApiKeyField({
  label,
  placeholder = label,
  value,
  disabled,
  maxLength,
  status,
  action,
  onChange,
  onBlur,
}: ModelApiKeyFieldProps): ReactElement {
  const isInvalid = status?.isValid === false

  return (
    <div className={cx('apiKeyRow', !!status && 'apiKeyRowWithStatus')}>
      <div className={cx('apiKeyInputWrap')}>
        <Input
          className={cx('apiKeyInput', isInvalid && 'controlInvalid')}
          size="sm"
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-label={label}
          aria-invalid={isInvalid || undefined}
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          maxLength={maxLength}
          onChange={(event) => onChange(event.currentTarget.value)}
          onBlur={onBlur}
        />
        {status && (
          <span
            className={cx(
              'apiKeyStatusOverlay',
              status.isValid ? 'apiKeyStateSuccess' : 'apiKeyStateError'
            )}
            role="img"
            aria-label={status.label}
          >
            {status.isValid ? (
              <CheckCircleIcon
                className={cx('apiKeyStateIcon')}
                size={17}
                weight="fill"
                aria-hidden="true"
              />
            ) : (
              <XCircleIcon
                className={cx('apiKeyStateIcon')}
                size={17}
                weight="fill"
                aria-hidden="true"
              />
            )}
          </span>
        )}
      </div>
      <Button
        className={cx('apiKeyAction')}
        size="sm"
        variant={action.variant}
        disabled={action.disabled}
        onClick={action.onClick}
      >
        {action.label}
      </Button>
    </div>
  )
}
