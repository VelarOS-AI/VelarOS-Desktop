import React, { memo, useCallback, useMemo, useState } from 'react'
import { Streamdown } from 'streamdown'

import type { HtmlArtifactBlock as HtmlArtifactContentBlock } from '@velaros/core/types'
import { Text } from '@velaros/ui/primitives/display/Text'
import { CopyButton } from '@velaros/ui/product/buttons/CopyButton'

import { WidgetFrame } from '@components/debug/toolRenders/widget/WidgetFrame'
import { buildWidgetHtml, getWidgetCodeLanguage } from '@components/debug/toolRenders/widget/widgetHtmlDocument'
import { WidgetToolbarSection } from '@components/debug/toolRenders/widget/WidgetToolbarSection'
import { DEFAULT_WIDGET_HEIGHT } from '@components/debug/toolRenders/widget/widgetToolConstants'
import { WidgetToolShell } from '@components/debug/toolRenders/widget/WidgetToolShell'
import { downloadTextFile } from '@utils/dom/download.utils'
import {
  buildStreamdownCodeFence,
  resolveStreamdownMarkdownMode,
  STREAMDOWN_MARKDOWN_CONTROLS,
  STREAMDOWN_MARKDOWN_LINK_SAFETY,
  STREAMDOWN_MARKDOWN_PLUGINS,
} from '@utils/markdown'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/debug/toolRenders/widget/WidgetToolRender.module.css'

function buildArtifactDownloadFilename(title: string): string {
  const baseName = title
    .trim()
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)

  return `${baseName || 'html-artifact'}.html`
}

const HtmlArtifactBlock = memo(function HtmlArtifactBlock({
  block,
}: {
  block: HtmlArtifactContentBlock
}): React.ReactElement {
  const { t } = useI18n()
  const [showCode, setShowCode] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const title = block.title.trim() || t('chat.htmlArtifactDefaultTitle')
  const artifactHtml = block.html
  const artifactPatches = block.patches ?? []
  const htmlDocument = useMemo(
    () => buildWidgetHtml(artifactHtml, artifactPatches),
    [artifactHtml, artifactPatches]
  )
  const artifactMarkdown = useMemo(
    () =>
      buildStreamdownCodeFence({
        code: artifactHtml,
        language: getWidgetCodeLanguage(artifactHtml),
      }),
    [artifactHtml]
  )
  const hasRenderableArtifact = !!artifactHtml
  const handleDownload = useCallback((): void => {
    downloadTextFile(buildArtifactDownloadFilename(title), htmlDocument, {
      mimeType: 'text/html;charset=utf-8',
    })
  }, [htmlDocument, title])

  const actions = hasRenderableArtifact ? (
    <WidgetToolbarSection
      copyLabel={t('chat.htmlArtifactCopyCode')}
      copiedLabel={t('chat.codeBlockCopied')}
      copyValue={artifactHtml}
      downloadLabel={t('chat.htmlArtifactDownloadHtml')}
      reloadLabel={t('chat.htmlArtifactReload')}
      showCode={showCode}
      showCodeLabel={t('chat.htmlArtifactShowCode')}
      hideCodeLabel={t('chat.htmlArtifactHideCode')}
      actionButtonClassName={styles.actionButton}
      onDownload={handleDownload}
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
    <WidgetToolShell title={title} actions={actions}>
      {!hasRenderableArtifact ? (
        <div className={styles.stateRoot}>
          <span className={styles.runningDot} aria-hidden="true" />
          <Text>{t('chat.htmlArtifactLoading')}</Text>
        </div>
      ) : showCode ? (
        <div className={styles.codeSlot}>
          <CopyButton
            value={artifactHtml}
            label={t('chat.codeBlockCopy')}
            copiedLabel={t('chat.codeBlockCopied')}
            className={styles.codeCopyButton}
          />
          <Streamdown
            mode={resolveStreamdownMarkdownMode({ isStreaming: !!block.isStreaming })}
            plugins={STREAMDOWN_MARKDOWN_PLUGINS}
            controls={{ ...STREAMDOWN_MARKDOWN_CONTROLS, code: false }}
            linkSafety={STREAMDOWN_MARKDOWN_LINK_SAFETY}
            className={styles.codeStreamdown}
          >
            {artifactMarkdown}
          </Streamdown>
        </div>
      ) : (
        <div className={styles.frameShell}>
          <WidgetFrame
            html={artifactHtml}
            artifactId={block.artifactId}
            patches={artifactPatches}
            patchRevision={block.patchRevision ?? artifactPatches.length}
            initialHeight={block.initialHeight ?? DEFAULT_WIDGET_HEIGHT}
            protocolText={block.protocolText ?? artifactHtml}
            reloadKey={reloadKey}
            sizeLockReady={!block.isStreaming}
            title={title}
          />
        </div>
      )}
    </WidgetToolShell>
  )
})

export { HtmlArtifactBlock }
