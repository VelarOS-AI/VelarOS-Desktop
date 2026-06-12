import React from 'react'
import { ArrowsClockwiseIcon, CodeIcon } from '@phosphor-icons/react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

export interface WidgetToolbarSectionProps {
  reloadLabel: string
  showCode: boolean
  showCodeLabel: string
  hideCodeLabel: string
  actionButtonClassName: string
  onReload: () => void
  onToggleCode: () => void
}

export function WidgetToolbarSection({
  reloadLabel,
  showCode,
  showCodeLabel,
  hideCodeLabel,
  actionButtonClassName,
  onReload,
  onToggleCode,
}: WidgetToolbarSectionProps): React.ReactElement {
  return (
    <>
      <IconButton
        label={reloadLabel}
        size="icon-sm"
        variant="ghost"
        className={actionButtonClassName}
        onClick={onReload}
      >
        <ArrowsClockwiseIcon size={14} />
      </IconButton>
      <IconButton
        label={showCode ? hideCodeLabel : showCodeLabel}
        size="icon-sm"
        variant={showCode ? 'secondary' : 'ghost'}
        className={actionButtonClassName}
        onClick={onToggleCode}
      >
        <CodeIcon size={14} />
      </IconButton>
    </>
  )
}
