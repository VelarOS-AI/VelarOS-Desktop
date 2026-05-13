import type { ReactElement, ReactNode } from 'react'
import { Button, IconButton, Inline } from '@velaros/ui-foundation'

export function TwoButtonDialogFooterPreview(props: {
  primaryLabel: string
  primaryVariant?: 'default' | 'destructive'
}): ReactElement {
  const { primaryLabel, primaryVariant = 'default' } = props

  return (
    <Inline gap="sm" justify="end">
      <Button variant="outline" size="sm">
        Cancel
      </Button>
      {primaryVariant === 'destructive' ? (
        <Button variant="destructive" size="sm">
          {primaryLabel}
        </Button>
      ) : (
        <Button size="sm">
          {primaryLabel}
        </Button>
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
