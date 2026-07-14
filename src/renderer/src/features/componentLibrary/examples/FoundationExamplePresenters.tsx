import type { ReactElement, ReactNode } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Inline } from '@velaros/ui/primitives/layout/Inline'

import { useI18n } from '@/i18n'

export function TwoButtonDialogFooterPreview(props: {
  primaryLabel: string
  primaryVariant?: 'default' | 'destructive'
}): ReactElement {
  const { primaryLabel, primaryVariant = 'default' } = props
  const { t } = useI18n()

  return (
    <Inline gap="sm" justify="end">
      <Button variant="outline" size="sm">
        {t('common.cancel')}
      </Button>
      {primaryVariant === 'destructive' ? (
        <Button variant="destructive" size="sm">
          {primaryLabel}
        </Button>
      ) : (
        <Button size="sm">{primaryLabel}</Button>
      )}
    </Inline>
  )
}

export function GhostIconSmPreview(props: { label: string; children: ReactNode }): ReactElement {
  return (
    <IconButton label={props.label} variant="ghost" size="icon-sm">
      {props.children}
    </IconButton>
  )
}
