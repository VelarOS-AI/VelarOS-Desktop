import React from 'react'
import { ArrowsClockwiseIcon, CodeIcon, DownloadSimpleIcon } from '@phosphor-icons/react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { CopyButton } from '@velaros/ui/product/buttons/CopyButton'

export interface WidgetToolbarSectionProps {
  copyLabel: string
  copiedLabel: string
  copyValue: string
  downloadLabel: string
  reloadLabel: string
  showCode: boolean
  showCodeLabel: string
  hideCodeLabel: string
  actionButtonClassName: string
  onDownload: () => void
  onReload: () => void
  onToggleCode: () => void
}

export function WidgetToolbarSection({
  copyLabel,
  copiedLabel,
  copyValue,
  downloadLabel,
  reloadLabel,
  showCode,
  showCodeLabel,
  hideCodeLabel,
  actionButtonClassName,
  onDownload,
  onReload,
  onToggleCode,
}: WidgetToolbarSectionProps): React.ReactElement {
  return (
    <>
      <CopyButton
        value={copyValue}
        label={copyLabel}
        copiedLabel={copiedLabel}
        className={actionButtonClassName}
      />
      <IconButton
        label={downloadLabel}
        size="icon-sm"
        variant="ghost"
        className={actionButtonClassName}
        onClick={onDownload}
      >
        <DownloadSimpleIcon size={14} />
      </IconButton>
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
