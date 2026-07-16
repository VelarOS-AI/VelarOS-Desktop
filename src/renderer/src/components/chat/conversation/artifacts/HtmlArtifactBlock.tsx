import React, { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'

import type { HtmlArtifactBlock as HtmlArtifactContentBlock } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'

import { WidgetFrame } from '@components/debug/toolRenders/widget/WidgetFrame'
import { buildWidgetHtml } from '@components/debug/toolRenders/widget/widgetHtmlDocument'
import { WidgetToolbarSection } from '@components/debug/toolRenders/widget/WidgetToolbarSection'
import { DEFAULT_WIDGET_HEIGHT } from '@components/debug/toolRenders/widget/widgetToolConstants'
import { useEventListener, useTimerScope } from '@hooks/generic'
import { downloadTextFile } from '@utils/dom/download.utils'
import { AutoScrollSuspendEventName } from '@utils/dom/scrollBehavior.utils'
import { useI18n } from '@/i18n'

import { HtmlArtifactSourceCode } from './HtmlArtifactSourceCode'

import styles from '@/styles/components/debug/toolRenders/widget/WidgetToolRender.module.css'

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

// iframe 上报的运行时错误里,只有结构性破损（协议解析/patch/render 失败）才意味着「渲染坏了」。
// window.onerror / unhandledrejection（phase: 'window' | 'script'）是渲染完成后的良性运行时
// 错误——页面显示正常也会抛,不该打扰用户。仅这类真破损才显示卡片内联重试提示。
function isGenuineArtifactRenderBreak(phase: unknown): boolean {
  return phase !== 'window' && phase !== 'script'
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
  const [renderBroken, setRenderBroken] = useState(false)
  const shellRef = useRef<HTMLDivElement>(null)
  const pendingScrollAnchorRef = useRef<Nullable<HtmlArtifactScrollAnchor>>(null)
  const title = block.title.trim() || t('chat.htmlArtifactDefaultTitle')
  const artifactHtml = block.html
  const artifactPatches = block.patches ?? []
  const htmlDocument = useMemo(
    () => buildWidgetHtml(artifactHtml, artifactPatches),
    [artifactHtml, artifactPatches]
  )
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
  const handleRetry = useCallback((): void => {
    captureScrollAnchor()
    setRenderBroken(false)
    setShowCode(false)
    setReloadKey((value) => value + 1)
  }, [captureScrollAnchor])

  // 自动修复已移除:iframe 渲染真损坏时只在卡片内联提示,由用户决定重试(重载 iframe),
  // 不再向对话注入任何消息。良性运行时错误静默忽略。
  useEventListener('velaros:widget-error', (event: Event) => {
    if (!(event instanceof CustomEvent) || !isObject(event.detail)) return
    const detail = event.detail as Record<string, unknown>
    if (detail.artifactId !== block.artifactId) return
    if (!isGenuineArtifactRenderBreak(detail.phase)) return
    setRenderBroken(true)
  })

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

  // 无壳渲染：制品直接融进聊天页,不加卡片外框/标题栏;工具按钮悬浮右上角,hover 才显。
  return (
    <div ref={shellRef} className={styles.chromelessRoot}>
      {hasRenderableArtifact && (
        <div className={styles.floatingActions}>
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
        </div>
      )}
      {!hasRenderableArtifact ? (
        <div className={styles.stateRoot}>
          <span className={styles.runningDot} aria-hidden="true" />
          <Text>{t('chat.htmlArtifactLoading')}</Text>
        </div>
      ) : showCode ? (
        <HtmlArtifactSourceCode source={artifactHtml} />
      ) : (
        <div className={styles.chromelessFrameShell}>
          {renderBroken && (
            <div className={styles.renderErrorNotice} role="status">
              <Text className={styles.renderErrorText}>{t('chat.htmlArtifactRenderError')}</Text>
              <Button variant="link" onClick={handleRetry}>
                {t('chat.htmlArtifactRetry')}
              </Button>
            </div>
          )}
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
    </div>
  )
})

export { HtmlArtifactBlock }
