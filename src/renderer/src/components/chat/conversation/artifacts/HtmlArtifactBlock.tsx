import React, { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'

import type { HtmlArtifactBlock as HtmlArtifactContentBlock } from '@velaros/core/types'
import { Text } from '@velaros/ui/primitives/display/Text'

import { WidgetFrame } from '@components/debug/toolRenders/widget/WidgetFrame'
import { buildWidgetHtml } from '@components/debug/toolRenders/widget/widgetHtmlDocument'
import { WidgetToolbarSection } from '@components/debug/toolRenders/widget/WidgetToolbarSection'
import { DEFAULT_WIDGET_HEIGHT } from '@components/debug/toolRenders/widget/widgetToolConstants'
import { WidgetToolShell } from '@components/debug/toolRenders/widget/WidgetToolShell'
import { useTimerScope } from '@hooks/generic'
import { downloadTextFile } from '@utils/dom/download.utils'
import { AutoScrollSuspendEventName } from '@utils/dom/scrollBehavior.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/debug/toolRenders/widget/WidgetToolRender.module.css'

import { tokenizeHtmlArtifactSource } from './htmlArtifactCodeTokenizer'

interface HtmlArtifactScrollAnchor {
  container: HTMLElement | Window
  top: number
}

function buildArtifactDownloadFilename(title: string): string {
  const baseName = title
    .trim()
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)

  return `${baseName || 'html-artifact'}.html`
}

function isScrollableHtmlArtifactContainer(element: HTMLElement): boolean {
  const style = window.getComputedStyle(element)
  return /(auto|scroll|overlay)/u.test(style.overflowY) && element.scrollHeight > element.clientHeight
}

function resolveHtmlArtifactScrollContainer(element: HTMLElement): HTMLElement | Window {
  let current = element.parentElement
  while (current) {
    if (isScrollableHtmlArtifactContainer(current)) return current
    current = current.parentElement
  }

  return window
}

function applyHtmlArtifactScrollDelta(container: HTMLElement | Window, delta: number): void {
  if (Math.abs(delta) < 1) return

  if (container instanceof HTMLElement) {
    container.scrollTop += delta
    return
  }

  window.scrollBy(0, delta)
}

function restoreHtmlArtifactScrollAnchor(
  anchor: HtmlArtifactScrollAnchor,
  shell: HTMLElement
): void {
  applyHtmlArtifactScrollDelta(anchor.container, shell.getBoundingClientRect().top - anchor.top)
}

function dispatchHtmlArtifactAutoScrollSuspend(container: HTMLElement | Window): void {
  container.dispatchEvent(new Event(AutoScrollSuspendEventName, { bubbles: true }))
}

const HtmlArtifactBlock = memo(function HtmlArtifactBlock({
  block,
}: {
  block: HtmlArtifactContentBlock
}): React.ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('HtmlArtifactBlock')
  const [showCode, setShowCode] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const shellRef = useRef<HTMLDivElement>(null)
  const pendingScrollAnchorRef = useRef<Nullable<HtmlArtifactScrollAnchor>>(null)
  const title = block.title.trim() || t('chat.htmlArtifactDefaultTitle')
  const artifactHtml = block.html
  const artifactPatches = block.patches ?? []
  const htmlDocument = useMemo(
    () => buildWidgetHtml(artifactHtml, artifactPatches),
    [artifactHtml, artifactPatches]
  )
  const codeTokens = useMemo(() => tokenizeHtmlArtifactSource(artifactHtml), [artifactHtml])
  const hasRenderableArtifact = !!artifactHtml
  const captureScrollAnchor = useCallback((): void => {
    const shell = shellRef.current
    if (!shell) return

    const container = resolveHtmlArtifactScrollContainer(shell)
    dispatchHtmlArtifactAutoScrollSuspend(container)
    pendingScrollAnchorRef.current = {
      container,
      top: shell.getBoundingClientRect().top,
    }
  }, [])
  const handleDownload = useCallback((): void => {
    downloadTextFile(buildArtifactDownloadFilename(title), htmlDocument, {
      mimeType: 'text/html;charset=utf-8',
    })
  }, [htmlDocument, title])

  useLayoutEffect(() => {
    const anchor = pendingScrollAnchorRef.current
    const shell = shellRef.current
    pendingScrollAnchorRef.current = null
    if (!anchor || !shell) return

    restoreHtmlArtifactScrollAnchor(anchor, shell)
    const animationFrameLease = timers.nextFrame(
      () => {
        restoreHtmlArtifactScrollAnchor(anchor, shell)
      },
      { label: 'html-artifact.restore-scroll-anchor' }
    )

    return () => {
      animationFrameLease.cancel()
    }
  }, [reloadKey, showCode, timers])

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
        captureScrollAnchor()
        setShowCode(false)
        setReloadKey((value) => value + 1)
      }}
      onToggleCode={() => {
        captureScrollAnchor()
        setShowCode((value) => !value)
      }}
    />
  ) : null

  return (
    <WidgetToolShell title={title} actions={actions} rootRef={shellRef}>
      {!hasRenderableArtifact ? (
        <div className={styles.stateRoot}>
          <span className={styles.runningDot} aria-hidden="true" />
          <Text>{t('chat.htmlArtifactLoading')}</Text>
        </div>
      ) : showCode ? (
        <pre className={styles.codeSource}>
          <code className={styles.codeSourceCode}>
            {codeTokens.map((token, index) => (
              <span key={`${index}:${token.kind}`} className={styles[`codeToken${token.kind}`]}>
                {token.value}
              </span>
            ))}
          </code>
        </pre>
      ) : (
        <div className={styles.frameShell}>
          <WidgetFrame
            html={artifactHtml}
            artifactId={block.artifactId}
            fitViewportWidth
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
