import React, { useCallback, useRef, useState } from 'react'
import {
  ArrowsClockwiseIcon,
  CheckIcon,
  CodeIcon,
  CornersOutIcon,
  CopyIcon,
  DownloadSimpleIcon,
} from '@phosphor-icons/react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import { useTimerScope } from '@hooks/generic'

const WidgetCopyResetDelayMs = 1600

export interface WidgetToolbarSectionProps {
  copyLabel: string
  copiedLabel: string
  copyValue: string
  downloadLabel: string
  previewLabel?: string
  reloadLabel: string
  showCode: boolean
  showCodeLabel: string
  hideCodeLabel: string
  actionButtonClassName: string
  onDownload: () => void
  onOpenPreview?: () => void
  onReload: () => void
  onToggleCode: () => void
}

export function WidgetToolbarSection({
  copyLabel,
  copiedLabel,
  copyValue,
  downloadLabel,
  previewLabel,
  reloadLabel,
  showCode,
  showCodeLabel,
  hideCodeLabel,
  actionButtonClassName,
  onDownload,
  onOpenPreview,
  onReload,
  onToggleCode,
}: WidgetToolbarSectionProps): React.ReactElement {
  const timers = useTimerScope('WidgetToolbarSection')
  const copiedResetTimerRef = useRef<Nullable<TimerLease>>(null)
  const [copied, setCopied] = useState(false)
  const copyButtonLabel = copied ? copiedLabel : copyLabel
  const handleCopy = useCallback((): void => {
    void navigator.clipboard.writeText(copyValue).then(() => {
      setCopied(true)
      copiedResetTimerRef.current?.cancel()
      copiedResetTimerRef.current = timers.after(
        WidgetCopyResetDelayMs,
        () => {
          copiedResetTimerRef.current = null
          setCopied(false)
        },
        { label: 'widget-toolbar.copy-reset' }
      )
    })
  }, [copyValue, timers])

  return (
    <>
      <IconButton
        label={copyButtonLabel}
        size="icon-sm"
        variant="ghost"
        className={actionButtonClassName}
        onClick={handleCopy}
      >
        {copied ? <CheckIcon size={14} weight="bold" /> : <CopyIcon size={14} />}
      </IconButton>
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
      {previewLabel && onOpenPreview ? (
        <IconButton
          label={previewLabel}
          size="icon-sm"
          variant="ghost"
          className={actionButtonClassName}
          onClick={onOpenPreview}
        >
          <CornersOutIcon size={14} />
        </IconButton>
      ) : null}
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
