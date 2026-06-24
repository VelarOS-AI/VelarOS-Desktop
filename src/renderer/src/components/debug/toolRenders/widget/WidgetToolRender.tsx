import React, { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { WarningCircleIcon, XIcon } from '@phosphor-icons/react'

import type { ToolCallBlock } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'

import { HtmlArtifactSourceCode } from '@components/chat/conversation/artifacts/HtmlArtifactSourceCode'
import { downloadTextFile } from '@utils/dom/download.utils'
import { useI18n } from '@/i18n'

import { clampHeight, readNumber, readString, resolveWidgetTitle } from './widgetArgs.utils'
import { WidgetFrame } from './WidgetFrame'
import { buildWidgetHtml } from './widgetHtmlDocument'
import { WidgetToolbarSection } from './WidgetToolbarSection'
import { DEFAULT_WIDGET_HEIGHT } from './widgetToolConstants'
import { WidgetToolShell } from './WidgetToolShell'

import styles from '@/styles/components/debug/toolRenders/widget/WidgetToolRender.module.css'

function buildWidgetDownloadFilename(title: string): string {
  const baseName = title
    .trim()
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)

  return `${baseName || 'widget'}.html`
}

const WidgetToolRender = memo(function WidgetToolRender({
  block,
}: {
  block: ToolCallBlock
  compact?: boolean
  sessionId?: string
}): React.ReactElement {
  const { locale, t } = useI18n()
  const [showCode, setShowCode] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const title = resolveWidgetTitle(block.args, locale, t('chat.widgetDefaultTitle'))
  const widgetArtifactSnapshot = block.widgetArtifactSnapshot
  const widgetCode = readString(widgetArtifactSnapshot?.htmlSource) || readString(block.args.widget_code)
  const initialHeight = clampHeight(readNumber(block.args.height) ?? DEFAULT_WIDGET_HEIGHT)
  const htmlDocument = useMemo(
    () => readString(widgetArtifactSnapshot?.compiledHtml) || (widgetCode ? buildWidgetHtml(widgetCode) : null),
    [widgetArtifactSnapshot?.compiledHtml, widgetCode]
  )
  const hasRenderableWidget = !!htmlDocument && !!widgetCode && !block.error
  const handleDownload = useCallback((): void => {
    if (!htmlDocument) return

    downloadTextFile(buildWidgetDownloadFilename(title), htmlDocument, {
      mimeType: 'text/html;charset=utf-8',
    })
  }, [htmlDocument, title])

  useEffect(() => {
    if (!previewOpen) return undefined

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setPreviewOpen(false)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [previewOpen])

  const actions = hasRenderableWidget ? (
    <WidgetToolbarSection
      copyLabel={t('chat.widgetCopyCode')}
      copiedLabel={t('chat.codeBlockCopied')}
      copyValue={widgetCode}
      downloadLabel={t('chat.widgetDownloadHtml')}
      previewLabel={t('chat.widgetOpenPreview')}
      reloadLabel={t('chat.widgetReload')}
      showCode={showCode}
      showCodeLabel={t('chat.widgetShowCode')}
      hideCodeLabel={t('chat.widgetHideCode')}
      actionButtonClassName={styles.actionButton}
      onDownload={handleDownload}
      onOpenPreview={() => {
        setPreviewOpen(true)
      }}
      onReload={() => {
        setShowCode(false)
        setReloadKey((value) => value + 1)
      }}
      onToggleCode={() => {
        setShowCode((value) => !value)
      }}
    />
  ) : null

  return (
    <>
      <WidgetToolShell title={title} actions={actions}>
        {block.error ? (
          <div className={styles.stateRoot}>
            <WarningCircleIcon size={14} weight="fill" />
            <Text>{block.error}</Text>
          </div>
        ) : !hasRenderableWidget ? (
          <div className={styles.stateRoot}>
            <span className={styles.runningDot} aria-hidden="true" />
            <Text>{t('chat.widgetLoading')}</Text>
          </div>
        ) : showCode ? (
          <HtmlArtifactSourceCode source={widgetCode} />
        ) : (
          <div className={styles.frameShell}>
            <WidgetFrame
              artifactId={block.widgetArtifact?.artifactId}
              fitViewportWidth
              html={widgetCode}
              initialHeight={initialHeight}
              reloadKey={reloadKey}
              title={title}
            />
          </div>
        )}
      </WidgetToolShell>
      {previewOpen && hasRenderableWidget ? (
        <div className={styles.previewOverlay} role="dialog" aria-modal="true" aria-label={title}>
          <div className={styles.previewHeader}>
            <Text className={styles.previewTitle}>{title}</Text>
            <IconButton
              label={t('chat.widgetClosePreview')}
              size="icon-md"
              variant="ghost"
              className={styles.previewCloseButton}
              onClick={() => {
                setPreviewOpen(false)
              }}
            >
              <XIcon size={18} />
            </IconButton>
          </div>
          <div className={styles.previewBody}>
            <div className={styles.previewFramePanel}>
              <WidgetFrame
                artifactId={block.widgetArtifact?.artifactId}
                fillHost
                fitViewportWidth
                html={widgetCode}
                initialHeight={initialHeight}
                reloadKey={reloadKey}
                title={title}
              />
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
})

export { WidgetToolRender }
