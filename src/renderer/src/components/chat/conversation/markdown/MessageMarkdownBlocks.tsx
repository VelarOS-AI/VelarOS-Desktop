import React, { memo, useEffect, useMemo, useState, type ReactElement } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  CaretRightIcon,
  CheckCircleIcon,
  PauseCircleIcon,
  StopCircleIcon,
  WarningCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import type { TextBlock } from '@shared/types'
import type { ChatMessageRunMarker } from '@/hooks/chat'
import { useDisclosurePresence } from '@/hooks/ui/useDisclosurePresence'
import { BubbleTooltip } from '@/components/ui'
import { useI18n } from '@/i18n'
import { mdComps } from '@/config/mdComps.config'
import { MarkdownCodeBlock } from '@/components/chat/conversation/markdown/MarkdownCodeBlock'
import { StyleUtils } from '@/utils/style/style.utils'
import {
  containsMarkdownTable,
  isCompleteMarkdownTableBlock,
} from '@/utils/markdown/streamingMarkdownFlush.utils'
import {
  endsWithMarkdownFenceLine,
  hasOpenMarkdownFence,
  splitStreamingMarkdownChunks,
} from '@/components/chat/conversation/markdown/messageBubbleMarkdownModel'
import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)
const MESSAGE_REMARK_PLUGINS = [remarkGfm]
const TailMarkerEligibleTags = ['p', 'li', 'h1', 'h2', 'h3', 'h4'] as const
const WebLinkPattern = /^https?:\/\//i
const ExternalNonWebLinkPattern = /^(mailto:|tel:)/i

export function ThinkingBlock({
  text,
  isStreaming = false,
  onOpenBrowserLink,
}: {
  text: string
  isStreaming?: boolean
  onOpenBrowserLink?: (url: string) => void | Promise<void>
}): ReactElement | null {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(isStreaming)
  const { mounted: isMounted, visible: isVisible } = useDisclosurePresence(expanded)
  const components = useTailAwareMarkdownComponents(text, null, undefined, onOpenBrowserLink)

  useEffect(() => {
    if (isStreaming) {
      setExpanded(true)
      return
    }

    setExpanded(false)
  }, [isStreaming])

  if (text.isBlank) {
    return null
  }

  const label = t('chat.thinkingProcess')

  return (
    <div className={cx('toolActivityDisclosure', 'thinkingBlock')}>
      <button
        type="button"
        className={cx('toolActivityToggle', isStreaming && 'toolActivityToggleRunning')}
        aria-expanded={expanded}
        title={label}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className={styles.toolActivityLabel}>{label}</span>
        <CaretRightIcon
          size={14}
          weight="bold"
          className={cx('toolActivityChevron', expanded && 'toolActivityChevronExpanded')}
          aria-hidden="true"
        />
      </button>
      {isMounted && (
        <div
          className={cx('toolActivityBodyShell', isVisible && 'toolActivityBodyShellExpanded')}
          aria-hidden={!isVisible}
        >
          <div className={styles.toolActivityBodyFrame}>
            <div className={styles.toolActivityBody}>
              <div className={cx('markdownContent', 'markdownThinkingContent')}>
                <ReactMarkdown remarkPlugins={MESSAGE_REMARK_PLUGINS} components={components}>
                  {text}
                </ReactMarkdown>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function isTailMarkdownNode(node: unknown, sourceText: string): boolean {
  if (!node || typeof node !== 'object') {
    return false
  }

  const position = Reflect.get(node, 'position')
  const end = position && typeof position === 'object' ? Reflect.get(position, 'end') : undefined
  const endOffset = end && typeof end === 'object' ? Reflect.get(end, 'offset') : undefined

  return typeof endOffset === 'number' && endOffset >= sourceText.trimEnd().length
}

function useTailAwareMarkdownComponents(
  sourceText: string,
  tailNode?: ReactElement | null,
  formatPathForDisplay?: (path: string) => string,
  onOpenBrowserLink?: (url: string) => void | Promise<void>
): typeof mdComps {
  return useMemo(() => {
    const markdownComponents = formatPathForDisplay
      ? {
          ...mdComps,
          code: (props: React.ComponentProps<typeof MarkdownCodeBlock>) => (
            <MarkdownCodeBlock {...props} formatPathForDisplay={formatPathForDisplay} />
          ),
        }
      : mdComps
    const linkAwareMarkdownComponents = onOpenBrowserLink
      ? {
          ...markdownComponents,
          a: ({
            href,
            onClick,
            ...props
          }: React.ComponentPropsWithoutRef<'a'>): ReactElement => {
            const link = typeof href === 'string' ? href : ''
            const shouldOpenInBrowser = WebLinkPattern.test(link)
            const shouldOpenExternally = ExternalNonWebLinkPattern.test(link)

            return (
              <a
                {...props}
                href={href}
                target={shouldOpenExternally ? '_blank' : props.target}
                rel={shouldOpenExternally ? 'noopener noreferrer' : props.rel}
                onClick={(event) => {
                  onClick?.(event)
                  if (event.defaultPrevented || !shouldOpenInBrowser || event.button !== 0) {
                    return
                  }

                  event.preventDefault()
                  void onOpenBrowserLink(link)
                }}
              />
            )
          },
        }
      : markdownComponents

    if (!tailNode) {
      return linkAwareMarkdownComponents
    }

    const tailAwareEntries = Object.fromEntries(
      TailMarkerEligibleTags.map((tag) => [
        tag,
        ({ node, children, ...props }: React.HTMLAttributes<HTMLElement> & { node?: unknown }) =>
          React.createElement(
            tag,
            props,
            children,
            isTailMarkdownNode(node, sourceText)
              ? React.cloneElement(tailNode, {
                  key: `marker:${tag}:${sourceText.length}`,
                })
              : null
          ),
      ])
    )

    return {
      ...linkAwareMarkdownComponents,
      ...tailAwareEntries,
    }
  }, [formatPathForDisplay, onOpenBrowserLink, sourceText, tailNode])
}

function getRunMarkerMeta(
  marker: ChatMessageRunMarker,
  t: ReturnType<typeof useI18n>['t']
): {
  label: string
  turnLabel: string | null
  detail: string | null
  toneClass: 'statusSuccess' | 'statusWarning' | 'statusError'
  icon: ReactElement
} {
  const turnLabel =
    marker.turnCount && marker.turnKind
      ? marker.turnKind === 'turn'
        ? t('status.turn', { count: marker.turnCount })
        : t('status.totalTurns', { count: marker.turnCount })
      : null

  switch (marker.status) {
    case 'completed':
      return {
        label: t('status.completed'),
        turnLabel,
        detail: null,
        toneClass: 'statusSuccess',
        icon: <CheckCircleIcon size={14} weight="fill" />,
      }
    case 'failed':
      return {
        label: t('status.failed'),
        turnLabel,
        detail: marker.detail ?? t('status.seeErrorInContent'),
        toneClass: 'statusError',
        icon: <XCircleIcon size={14} weight="fill" />,
      }
    case 'aborted':
      return {
        label: t('status.aborted'),
        turnLabel,
        detail: marker.detail ?? t('status.runAbortedDescription'),
        toneClass: 'statusWarning',
        icon: <StopCircleIcon size={14} weight="fill" />,
      }
    case 'max-steps':
      return {
        label: t('status.maxSteps'),
        turnLabel,
        detail: marker.detail ?? t('status.maxStepsDescription'),
        toneClass: 'statusWarning',
        icon: <WarningCircleIcon size={14} weight="fill" />,
      }
    case 'awaiting-confirmation':
      return {
        label: t('status.awaitingConfirmation'),
        turnLabel,
        detail: marker.detail ?? t('status.awaitingConfirmationDescription'),
        toneClass: 'statusWarning',
        icon: <PauseCircleIcon size={14} weight="fill" />,
      }
    case 'awaiting-input':
      return {
        label: t('status.awaitingInput'),
        turnLabel,
        detail: marker.detail ?? t('status.awaitingInputDescription'),
        toneClass: 'statusWarning',
        icon: <PauseCircleIcon size={14} weight="fill" />,
      }
  }
}

function MessageStatusMarker({ marker }: { marker: ChatMessageRunMarker }): ReactElement {
  const { t } = useI18n()
  const meta = getRunMarkerMeta(marker, t)
  const tooltip = [meta.label, meta.turnLabel].filter(Boolean).join('\n')

  return (
    <BubbleTooltip
      side="top"
      align="center"
      sideOffset={6}
      delayDuration={80}
      disableHoverableContent
      ariaLabel={tooltip}
      content={
        <div className={styles.statusMarkerTooltip}>
          <div className={styles.statusMarkerTooltipTitle}>{meta.label}</div>
          {!!meta.turnLabel && (
            <>
              <span className={styles.statusMarkerTooltipSeparator} aria-hidden="true" />
              <div className={styles.statusMarkerTooltipMeta}>{meta.turnLabel}</div>
            </>
          )}
        </div>
      }
    >
      <span
        className={StyleUtils.cx(styles.statusMarker, styles[meta.toneClass])}
        aria-label={tooltip}
      >
        {meta.icon}
      </span>
    </BubbleTooltip>
  )
}

export function MessageMarkdownBlock({
  block,
  tailMarker,
  formatPathForDisplay,
  onOpenBrowserLink,
}: {
  block: TextBlock
  tailMarker?: ChatMessageRunMarker | null
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
}): ReactElement | null {
  const tailMarkerNode = tailMarker ? <MessageStatusMarker marker={tailMarker} /> : null
  const components = useTailAwareMarkdownComponents(
    block.text,
    tailMarkerNode,
    formatPathForDisplay,
    onOpenBrowserLink
  )

  if (block.text.isBlank) {
    return null
  }

  return (
    <div className={cx('markdownContent', block.tone === 'error' && 'markdownError')}>
      <ReactMarkdown remarkPlugins={MESSAGE_REMARK_PLUGINS} components={components}>
        {block.text}
      </ReactMarkdown>
    </div>
  )
}

const StreamingMarkdownChunkBlock = memo(function StreamingMarkdownChunkBlock({
  text,
  showCaret,
  formatPathForDisplay,
  onOpenBrowserLink,
}: {
  text: string
  showCaret: boolean
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
}): ReactElement | null {
  const caretNode = showCaret ? <span className={styles.streamingCaret} aria-hidden="true" /> : null
  const components = useTailAwareMarkdownComponents(
    text,
    caretNode,
    formatPathForDisplay,
    onOpenBrowserLink
  )
  const showFallbackCaret =
    showCaret && (hasOpenMarkdownFence(text) || endsWithMarkdownFenceLine(text))
  const shouldPreservePlainText =
    showCaret && containsMarkdownTable(text) && !isCompleteMarkdownTableBlock(text)

  if (text.isBlank) {
    return null
  }

  if (shouldPreservePlainText) {
    return (
      <div className={cx('markdownContent', 'streamingMarkdownChunk')}>
        <pre className={styles.streamingPlainText}>
          {text}
          {caretNode}
        </pre>
      </div>
    )
  }

  return (
    <div className={cx('markdownContent', 'streamingMarkdownChunk')}>
      <ReactMarkdown remarkPlugins={MESSAGE_REMARK_PLUGINS} components={components}>
        {text}
      </ReactMarkdown>
      {showFallbackCaret ? <span className={styles.streamingCaret} aria-hidden="true" /> : null}
    </div>
  )
})

export function StreamingTextBlock({
  block,
  showCaret,
  formatPathForDisplay,
  onOpenBrowserLink,
}: {
  block: TextBlock
  showCaret: boolean
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
}): ReactElement | null {
  if (block.text.isBlank) {
    return null
  }

  const chunks = splitStreamingMarkdownChunks(block.text)

  return (
    <div className={styles.streamingMarkdownStack}>
      {chunks.map((chunk) => (
        <StreamingMarkdownChunkBlock
          key={chunk.key}
          text={chunk.text}
          showCaret={showCaret && chunk.isTail}
          formatPathForDisplay={formatPathForDisplay}
          onOpenBrowserLink={onOpenBrowserLink}
        />
      ))}
    </div>
  )
}
