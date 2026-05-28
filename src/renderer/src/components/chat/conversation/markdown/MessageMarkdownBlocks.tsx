import React, { memo, type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import {
  CaretRightIcon,
  CheckCircleIcon,
  GlobeHemisphereWestIcon,
  PauseCircleIcon,
  StopCircleIcon,
  WarningCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'
import ReactMarkdown from 'react-markdown'

import { BubbleTooltip, Link } from '@velaros/ui-foundation'

import type { AppLocale, TextBlock } from '@shared/types'
import { MarkdownCodeBlock } from '@components/chat/conversation/markdown/MarkdownCodeBlock'
import {
  endsWithMarkdownFenceLine,
  hasOpenMarkdownFence,
  splitStreamingMarkdownChunks,
} from '@components/chat/conversation/markdown/messageBubbleMarkdownModel'
import {
  MESSAGE_REHYPE_PLUGINS,
  MESSAGE_REMARK_PLUGINS,
} from '@components/chat/conversation/markdown/messageMarkdownPlugins'
import type { ChatMessageRunMarker } from '@hooks/chat'
import { useDisclosurePresence } from '@hooks/ui/useDisclosurePresence'
import {
  containsMarkdownTable,
  isCompleteMarkdownTableBlock,
} from '@utils/markdown/streamingMarkdownFlush.utils'
import { mdComps } from '@/config/mdComps.config'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)
/** Slots reserved so caret / run marker attaches to only one AST node (`li` + inner `p` often share EOF). */
type MarkdownTailUiSlot = { consumed: boolean }

/** Block tags eligible for tail UI (caret / run marker). */
const TailMarkerEligibleTags = ['p', 'li', 'h1', 'h2', 'h3', 'h4'] as const
const WebLinkPattern = /^https?:\/\//i
const ExternalNonWebLinkPattern = /^(mailto:|tel:)/i

export function ThinkingBlock({
  text,
  translatedLocale = null,
  isStreaming = false,
  autoCollapse = false,
  messageId,
  blockIndex,
  onTranslateThinkingBlock,
}: {
  text: string
  translatedLocale?: LooseOptional<AppLocale>
  isStreaming?: boolean
  autoCollapse?: boolean
  messageId: string
  blockIndex?: number
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
}): Nullable<ReactElement> {
  const { t, locale } = useI18n()
  const [expanded, setExpanded] = useState(isStreaming && !autoCollapse)
  const [isTranslating, setIsTranslating] = useState(false)
  const [translateError, setTranslateError] = useState<Nullable<string>>(null)
  const { mounted: isMounted, visible: isVisible } = useDisclosurePresence(expanded)

  useEffect(() => {
    if (autoCollapse || !isStreaming) {
      setExpanded(false)
      return
    }

    setExpanded(true)
  }, [autoCollapse, isStreaming])

  useEffect(() => {
    if (translatedLocale === locale) {
      setIsTranslating(false)
      setTranslateError(null)
    }
  }, [locale, translatedLocale])

  if (text.isBlank) {
    return null
  }

  const label = t('chat.thinkingProcess')
  const canTranslate =
    !isStreaming &&
    !!onTranslateThinkingBlock &&
    isPresent(blockIndex)

  const handleTranslate = async (): Promise<void> => {
    if (!canTranslate || isTranslating || !isPresent(blockIndex)) {
      return
    }

    setTranslateError(null)
    setIsTranslating(true)
    try {
      await onTranslateThinkingBlock({
        messageId,
        blockIndex,
        text,
      })
    } catch {
      setTranslateError(t('chat.thinkingTranslateFailed'))
      setIsTranslating(false)
    }
  }

  return (
    <div className={cx('toolActivityDisclosure', 'thinkingBlock')}>
      <button
        type="button"
        className={cx(
          'toolActivityToggle',
          isStreaming && !autoCollapse && 'toolActivityToggleRunning'
        )}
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
          className={cx(
            'toolActivityBodyShell',
            expanded && isVisible && 'toolActivityBodyShellExpanded'
          )}
          aria-hidden={!isVisible}
        >
          <div className={styles.toolActivityBodyFrame}>
            <div className={styles.toolActivityBody}>
              <pre className={styles.thinkingPlainText}>{text}</pre>
              {canTranslate ? (
                <div className={styles.thinkingTranslateRow}>
                  <button
                    type="button"
                    className={styles.thinkingTranslateButton}
                    disabled={isTranslating}
                    title={t('chat.thinkingTranslate')}
                    onClick={() => {
                      void handleTranslate()
                    }}
                  >
                    <GlobeHemisphereWestIcon size={13} aria-hidden="true" />
                    <span>
                      {isTranslating ? t('chat.thinkingTranslating') : t('chat.thinkingTranslate')}
                    </span>
                  </button>
                  {translateError ? (
                    <span className={styles.thinkingTranslateError}>{translateError}</span>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function isTailMarkdownNode(node: unknown, sourceText: string): boolean {
  if (!node || !isObject(node)) {
    return false
  }

  const position = (node as Record<string, unknown>).position
  const end = optionalWhenLazy(position && isObject(position), () =>
    (position as Record<string, unknown>).end
  )
  const endOffset = optionalWhenLazy(end && isObject(end), () =>
    (end as Record<string, unknown>).offset
  )

  return isNumber(endOffset) && endOffset >= sourceText.trimEnd().length
}

function useTailAwareMarkdownComponents(
  sourceText: string,
  tailNode?: LooseOptional<ReactElement>,
  formatPathForDisplay?: (path: string) => string,
  onOpenBrowserLink?: (url: string) => void | Promise<void>,
  tailUiSlotRef?: React.RefObject<Nullable<MarkdownTailUiSlot>>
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
            rel,
            target,
            ...props
          }: React.ComponentPropsWithoutRef<'a'>): ReactElement => {
            const link = isString(href) ? href : ''
            const shouldOpenInBrowser = WebLinkPattern.test(link)
            const shouldOpenExternally = ExternalNonWebLinkPattern.test(link)

            return (
              <Link
                href={href}
                external={shouldOpenExternally}
                {...props}
                {...(shouldOpenExternally ? {} : { rel, target })}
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
        ({ node, children, ...props }: React.HTMLAttributes<HTMLElement> & { node?: any }) => {
          const atTail = isTailMarkdownNode(node, sourceText)
          const tailUiSlot = toNullable(tailUiSlotRef?.current)
          let showTail = false
          if (tailUiSlot) {
            if (atTail && !tailUiSlot.consumed) {
              tailUiSlot.consumed = true
              showTail = true
            }
          } else {
            showTail = atTail
          }

          return React.createElement(
            tag,
            props,
            children,
            showTail
              ? React.cloneElement(tailNode, {
                  key: `marker:${tag}:${sourceText.length}`,
                })
              : null
          )
        },
      ])
    )

    return {
      ...linkAwareMarkdownComponents,
      ...tailAwareEntries,
    }
  }, [formatPathForDisplay, onOpenBrowserLink, sourceText, tailNode, tailUiSlotRef])
}

function getRunMarkerMeta(
  marker: ChatMessageRunMarker,
  t: ReturnType<typeof useI18n>['t']
): {
  label: string
  turnLabel: Nullable<string>
  detail: Nullable<string>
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
  const tooltip = [meta.label, meta.turnLabel].filter((value) => !!value).join('\n')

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
        className={cx("statusMarker", meta.toneClass)}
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
  tailMarker?: LooseOptional<ChatMessageRunMarker>
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
}): Nullable<ReactElement> {
  const tailUiSlotRef = useRef<MarkdownTailUiSlot>(null)
  if (tailMarker && !tailUiSlotRef.current) {
    tailUiSlotRef.current = { consumed: false }
  }
  if (!tailMarker) {
    tailUiSlotRef.current = null
  }
  if (tailUiSlotRef.current) {
    tailUiSlotRef.current.consumed = false
  }

  const tailMarkerNode = tailMarker ? <MessageStatusMarker marker={tailMarker} /> : null
  const components = useTailAwareMarkdownComponents(
    block.text,
    tailMarkerNode,
    formatPathForDisplay,
    onOpenBrowserLink,
    optionalWhen(tailMarker, tailUiSlotRef)
  )

  if (block.text.isBlank) {
    return null
  }

  return (
    <div className={cx('markdownContent', block.tone === 'error' && 'markdownError')}>
      <ReactMarkdown
        remarkPlugins={MESSAGE_REMARK_PLUGINS}
        rehypePlugins={MESSAGE_REHYPE_PLUGINS}
        components={components}
      >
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
}): Nullable<ReactElement> {
  const caretTailSlotRef = useRef<MarkdownTailUiSlot>(null)
  if (showCaret && !caretTailSlotRef.current) {
    caretTailSlotRef.current = { consumed: false }
  }
  if (!showCaret) {
    caretTailSlotRef.current = null
  }
  if (caretTailSlotRef.current) {
    caretTailSlotRef.current.consumed = false
  }

  const caretNode = showCaret ? <span className={styles.streamingCaret} aria-hidden="true" /> : null
  const components = useTailAwareMarkdownComponents(
    text,
    caretNode,
    formatPathForDisplay,
    onOpenBrowserLink,
    optionalWhen(showCaret, caretTailSlotRef)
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
      <ReactMarkdown
        remarkPlugins={MESSAGE_REMARK_PLUGINS}
        rehypePlugins={MESSAGE_REHYPE_PLUGINS}
        components={components}
      >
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
}): Nullable<ReactElement> {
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
