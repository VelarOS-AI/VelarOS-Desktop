import React, {
  memo,
  type ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ArrowSquareOutIcon,
  CaretDoubleDownIcon,
  CaretDoubleUpIcon,
  CaretRightIcon,
  CheckCircleIcon,
  GlobeHemisphereWestIcon,
  PauseCircleIcon,
  StopCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import { type Components as StreamdownComponents, Streamdown } from 'streamdown'

import type { TextBlock, ThinkingBlock as ThinkingContentBlock } from '@velaros/core/types'
import type { TimerLease } from '@velaros/core/utils/TimerScope'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Link } from '@velaros/ui/primitives/display/Link'
import { BubbleTooltip } from '@velaros/ui/primitives/overlays/Tooltip'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import type { ChatMessageRunMarker } from '@hooks/chat'
import {
  type MarkdownTailUiSlot,
  useMessageMarkdownComponents,
} from '@hooks/chat/messages/useMessageMarkdownComponents'
import { useTimerScope } from '@hooks/generic'
import { useDisclosurePresence } from '@hooks/ui/useDisclosurePresence'
import {
  getStreamingThinkingDisplayText,
  getThinkingBlockDisplayText,
  getThinkingTranslationButtonKind,
  shouldAutoTranslateThinkingBlock,
} from '@utils/chat/thinkingTranslation.utils'
import { AutoScrollSuspendEventName } from '@utils/dom/scrollBehavior.utils'
import {
  countCodeBlockLines,
  EXPANDABLE_CODE_BLOCK_INITIAL_VISIBLE_LINES,
  getNextVisibleCodeBlockLines,
  shouldCollapseCodeBlock,
  shouldShowCodeBlockCollapseButton,
} from '@utils/markdown/expandableCodeBlock.utils'
import {
  normalizeMessageMarkdownFileReference,
  resolveMessageMarkdownHrefTarget,
} from '@utils/markdown/messageMarkdownLinks.utils'
import {
  resolveStreamdownMarkdownMode,
  STREAMDOWN_MARKDOWN_CONTROLS,
  STREAMDOWN_MARKDOWN_LINK_SAFETY,
  STREAMDOWN_MARKDOWN_PLUGINS,
} from '@utils/markdown/streamdownMarkdown.config'
import { prepareStreamdownMarkdownText } from '@utils/markdown/streamdownMarkdownSource.utils'
import {
  STREAMING_REVEAL_INTERVAL_MS,
  takeNextStreamingRevealText,
} from '@utils/streaming/streamingRevealText.utils'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)
const MESSAGE_STREAMDOWN_CLASS_NAME = 'space-y-0'
const CodeLanguageClassPattern = /(?:^|\s)language-([^\s]+)/u
const NonExpandableCodeBlockLanguages = new Set(['mermaid'])
const MaxAnimatedThinkingRevealKeys = 500
const AnimatedThinkingRevealKeys = new Set<string>()
const ThinkingRevealAnimatedTextLengthByKey = new Map<string, number>()
const MaxRememberedStreamingRevealKeys = 500
const StreamingRevealVisibleTextByKey = new Map<string, string>()
const StreamingRevealInstantTextLengthByKey = new Map<string, number>()

interface ExpandableCodeBlockState {
  code: string
  visibleLines: number
  measuredTotalLines: Nullable<number>
}

function pruneOldestThinkingRevealKey(): void {
  if (AnimatedThinkingRevealKeys.size >= MaxAnimatedThinkingRevealKeys) {
    const oldestKey = AnimatedThinkingRevealKeys.values().next().value
    if (isString(oldestKey)) {
      AnimatedThinkingRevealKeys.delete(oldestKey)
      ThinkingRevealAnimatedTextLengthByKey.delete(oldestKey)
      StreamingRevealVisibleTextByKey.delete(oldestKey)
      StreamingRevealInstantTextLengthByKey.delete(oldestKey)
    }
  }
}

function reserveThinkingRevealAnimation(revealKey: string): boolean {
  if (AnimatedThinkingRevealKeys.has(revealKey)) return false

  pruneOldestThinkingRevealKey()

  AnimatedThinkingRevealKeys.add(revealKey)
  return true
}

function countDisplayCharacters(text: string): number {
  return Array.from(text).length
}

function rememberStreamingRevealInstantTextLength(revealKey: string, text: string): void {
  StreamingRevealInstantTextLengthByKey.set(revealKey, countDisplayCharacters(text))
}

function rememberThinkingRevealAnimatedTextLength(revealKey: string, textLength: number): void {
  const previousLength = ThinkingRevealAnimatedTextLengthByKey.get(revealKey) ?? 0
  if (textLength > previousLength) {
    ThinkingRevealAnimatedTextLengthByKey.set(revealKey, textLength)
  }
}

function renderStreamingThinkingText(
  text: string,
  animatedTextStartIndex: number
): React.ReactNode {
  const characters = Array.from(text)
  const normalizedStartIndex = Math.max(
    0,
    Math.min(animatedTextStartIndex, characters.length)
  )
  if (normalizedStartIndex >= characters.length) return text

  return (
    <>
      {characters.slice(0, normalizedStartIndex).join('')}
      {characters.slice(normalizedStartIndex).map((char, offset) => {
        const index = normalizedStartIndex + offset

        return (
          <span key={`${index}-${char}`} className={styles.thinkingPlainTextStreamingChar}>
            {char}
          </span>
        )
      })}
    </>
  )
}

function useStreamingThinkingAnimationStartIndex({
  isStreaming,
  revealKey,
  text,
  shouldAnimateInitialText,
}: {
  isStreaming: boolean
  revealKey: string
  text: string
  shouldAnimateInitialText: boolean
}): number {
  const textLength = useMemo(() => countDisplayCharacters(text), [text])
  const animatedTextStartIndex = useMemo(() => {
    if (!isStreaming) return textLength

    const rememberedLength = ThinkingRevealAnimatedTextLengthByKey.get(revealKey)
    if (isPresent(rememberedLength)) return Math.min(rememberedLength, textLength)

    const instantLength = StreamingRevealInstantTextLengthByKey.get(revealKey)
    if (isPresent(instantLength)) return Math.min(instantLength, textLength)

    return shouldAnimateInitialText ? 0 : textLength
  }, [isStreaming, revealKey, shouldAnimateInitialText, textLength])

  useLayoutEffect(() => {
    if (!isStreaming) return
    if (
      !shouldAnimateInitialText &&
      !ThinkingRevealAnimatedTextLengthByKey.has(revealKey) &&
      !StreamingRevealInstantTextLengthByKey.has(revealKey)
    ) return

    rememberThinkingRevealAnimatedTextLength(revealKey, textLength)
  }, [isStreaming, revealKey, shouldAnimateInitialText, textLength])

  return animatedTextStartIndex
}

function readStreamingRevealInitialText({
  targetText,
  isStreaming,
  revealKey,
  rememberVisibleText,
}: {
  targetText: string
  isStreaming: boolean
  revealKey: string
  rememberVisibleText: boolean
}): string {
  if (!isStreaming) return targetText
  if (!rememberVisibleText) return ''

  rememberStreamingRevealInstantTextLength(revealKey, targetText)
  return targetText
}

function rememberStreamingRevealVisibleText({
  revealKey,
  text,
  rememberVisibleText,
}: {
  revealKey: string
  text: string
  rememberVisibleText: boolean
}): void {
  if (!rememberVisibleText) return

  if (StreamingRevealVisibleTextByKey.has(revealKey)) {
    StreamingRevealVisibleTextByKey.delete(revealKey)
  } else if (StreamingRevealVisibleTextByKey.size >= MaxRememberedStreamingRevealKeys) {
    const oldestKey = StreamingRevealVisibleTextByKey.keys().next().value
    if (isString(oldestKey)) {
      StreamingRevealVisibleTextByKey.delete(oldestKey)
      StreamingRevealInstantTextLengthByKey.delete(oldestKey)
      ThinkingRevealAnimatedTextLengthByKey.delete(oldestKey)
    }
  }

  StreamingRevealVisibleTextByKey.set(revealKey, text)
}

function useThinkingRevealAnimationOnce({
  isStreaming,
  revealKey,
}: {
  isStreaming: boolean
  revealKey: string
}): boolean {
  const [animatedRevealKey, setAnimatedRevealKey] = useState<Nullable<string>>(() =>
    isStreaming && reserveThinkingRevealAnimation(revealKey) ? revealKey : null
  )

  useEffect(() => {
    if (!isStreaming) {
      setAnimatedRevealKey(null)
      return
    }

    setAnimatedRevealKey((current) => {
      if (current === revealKey) return current
      return reserveThinkingRevealAnimation(revealKey) ? revealKey : null
    })
  }, [isStreaming, revealKey])

  return animatedRevealKey === revealKey
}

function useStreamingRevealDisplayText({
  targetText,
  isStreaming,
  revealKey,
  rememberVisibleText = false,
}: {
  targetText: string
  isStreaming: boolean
  revealKey: string
  rememberVisibleText?: boolean
}): string {
  const [visibleText, setVisibleText] = useState(() =>
    readStreamingRevealInitialText({
      targetText,
      isStreaming,
      revealKey,
      rememberVisibleText,
    })
  )
  const targetTextRef = useRef(targetText)
  const visibleTextRef = useRef(visibleText)
  const revealKeyRef = useRef(revealKey)
  const rememberVisibleTextRef = useRef(rememberVisibleText)
  const hasRevealedStreamingTextRef = useRef(isStreaming)
  const isStreamingRef = useRef(isStreaming)
  const revealTimerRef = useRef<LooseOptional<TimerLease>>(null)
  const timers = useTimerScope('useStreamingRevealDisplayText')

  const clearRevealTimer = useCallback(() => {
    if (!revealTimerRef.current) return

    revealTimerRef.current.cancel()
    revealTimerRef.current = null
  }, [])

  const revealNextCharacter = useCallback(() => {
    revealTimerRef.current = null

    setVisibleText((currentText) => {
      const nextText = takeNextStreamingRevealText(currentText, targetTextRef.current)
      visibleTextRef.current = nextText
      rememberStreamingRevealVisibleText({
        revealKey: revealKeyRef.current,
        text: nextText,
        rememberVisibleText: rememberVisibleTextRef.current,
      })
      if (nextText === targetTextRef.current && !isStreamingRef.current) {
        hasRevealedStreamingTextRef.current = false
      }
      return nextText
    })
  }, [])

  useLayoutEffect(() => {
    targetTextRef.current = targetText
    isStreamingRef.current = isStreaming
    rememberVisibleTextRef.current = rememberVisibleText

    if (revealKeyRef.current !== revealKey) {
      revealKeyRef.current = revealKey
      hasRevealedStreamingTextRef.current = isStreaming
      clearRevealTimer()
      const nextText = readStreamingRevealInitialText({
        targetText,
        isStreaming,
        revealKey,
        rememberVisibleText,
      })
      visibleTextRef.current = nextText
      rememberStreamingRevealVisibleText({ revealKey, text: nextText, rememberVisibleText })
      setVisibleText(nextText)
    }

    if (isStreaming) {
      hasRevealedStreamingTextRef.current = true
    }

    const shouldReveal =
      isStreaming || (hasRevealedStreamingTextRef.current && visibleTextRef.current !== targetText)

    if (!shouldReveal) {
      clearRevealTimer()
      visibleTextRef.current = targetText
      rememberStreamingRevealVisibleText({ revealKey, text: targetText, rememberVisibleText })
      setVisibleText(targetText)
      return
    }

    const alignedText = takeNextStreamingRevealText(visibleTextRef.current, targetText)
    if (alignedText === visibleTextRef.current && revealTimerRef.current) return

    if (visibleTextRef.current !== targetText && !revealTimerRef.current) {
      revealTimerRef.current = timers.after(
        STREAMING_REVEAL_INTERVAL_MS,
        revealNextCharacter,
        { label: 'chat.markdown.streamingReveal.next' }
      )
    }
  }, [
    clearRevealTimer,
    isStreaming,
    rememberVisibleText,
    revealKey,
    revealNextCharacter,
    targetText,
    timers,
  ])

  useEffect(() => clearRevealTimer, [clearRevealTimer])

  useEffect(() => {
    const shouldReveal =
      isStreaming || (hasRevealedStreamingTextRef.current && visibleText !== targetText)
    if (!shouldReveal || visibleText === targetText || revealTimerRef.current) return

    revealTimerRef.current = timers.after(
      STREAMING_REVEAL_INTERVAL_MS,
      revealNextCharacter,
      { label: 'chat.markdown.streamingReveal.catchup' }
    )
  }, [isStreaming, revealNextCharacter, targetText, timers, visibleText])

  return visibleText
}

function ThinkingBlockInner({
  block,
  isStreaming = false,
  autoCollapse = false,
  messageId,
  blockIndex,
  onTranslateThinkingBlock,
  streamingRevealSegmentKey,
  onStreamingThinkingRevealStateChange,
}: {
  block: ThinkingContentBlock
  isStreaming?: boolean
  autoCollapse?: boolean
  messageId: string
  blockIndex?: number
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  streamingRevealSegmentKey?: string
  onStreamingThinkingRevealStateChange?: (request: {
    segmentKey: string
    isComplete: boolean
  }) => void
}): Nullable<ReactElement> {
  const { t, locale } = useI18n()
  const { autoTranslateThinking } = useSystemConfig().modelProvider.thinking
  const [expanded, setExpanded] = useState(() => isStreaming && !autoCollapse)
  const [isTranslating, setIsTranslating] = useState(false)
  const [translateError, setTranslateError] = useState<Nullable<string>>(null)
  const autoTranslateRequestKeyRef = useRef<Nullable<string>>(null)
  const { mounted: isMounted, visible: isVisible } = useDisclosurePresence(expanded)
  const fullDisplayText = getThinkingBlockDisplayText(block, locale)
  const displayText = getStreamingThinkingDisplayText(fullDisplayText, { streaming: isStreaming })
  const revealKey = `${messageId}:${blockIndex ?? 'thinking'}:${block.streamId ?? 'stream'}`
  const visibleDisplayText = useStreamingRevealDisplayText({
    targetText: displayText,
    isStreaming,
    revealKey,
    rememberVisibleText: true,
  })
  const shouldAnimateStreamingText = useThinkingRevealAnimationOnce({
    isStreaming,
    revealKey,
  })
  const animatedTextStartIndex = useStreamingThinkingAnimationStartIndex({
    isStreaming,
    revealKey,
    text: visibleDisplayText,
    shouldAnimateInitialText: shouldAnimateStreamingText,
  })
  const buttonKind = getThinkingTranslationButtonKind(block, locale)
  const canTranslate =
    !isStreaming && !!onTranslateThinkingBlock && isPresent(blockIndex) && buttonKind !== 'hidden'

  useEffect(() => {
    if (autoCollapse) {
      setExpanded(false)
    }
  }, [autoCollapse])

  useEffect(() => {
    if (buttonKind !== 'translate') {
      setIsTranslating(false)
      setTranslateError(null)
    }
  }, [buttonKind, locale])

  useEffect(() => {
    if (!streamingRevealSegmentKey || !onStreamingThinkingRevealStateChange) return

    onStreamingThinkingRevealStateChange({
      segmentKey: streamingRevealSegmentKey,
      isComplete: visibleDisplayText === displayText,
    })
  }, [
    displayText,
    onStreamingThinkingRevealStateChange,
    streamingRevealSegmentKey,
    visibleDisplayText,
  ])

  const handleTranslate = useCallback(async (): Promise<void> => {
    if (!canTranslate || isTranslating || !isPresent(blockIndex)) return

    setTranslateError(null)
    setIsTranslating(true)
    try {
      await onTranslateThinkingBlock({
        messageId,
        blockIndex,
        text: block.text,
      })
    } catch {
      setTranslateError(t('chat.thinkingTranslateFailed'))
      setIsTranslating(false)
    }
  }, [block.text, blockIndex, canTranslate, isTranslating, messageId, onTranslateThinkingBlock, t])

  useEffect(() => {
    if (
      !canTranslate ||
      isTranslating ||
      !isPresent(blockIndex) ||
      !shouldAutoTranslateThinkingBlock(block, locale, autoTranslateThinking)
    ) return

    const requestKey = `${messageId}:${blockIndex}:${locale}:${block.text}`
    if (autoTranslateRequestKeyRef.current === requestKey) return

    autoTranslateRequestKeyRef.current = requestKey
    void handleTranslate()
  }, [
    autoTranslateThinking,
    block,
    block.text,
    blockIndex,
    canTranslate,
    handleTranslate,
    isTranslating,
    locale,
    messageId,
  ])

  if (displayText.isBlank) return null

  const label = t('chat.thinkingProcess')
  const translateButtonLabel =
    buttonKind === 'show-original'
      ? t('chat.thinkingShowOriginal')
      : buttonKind === 'show-translation'
        ? t('chat.thinkingShowTranslation')
        : t('chat.thinkingTranslate')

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
        onClick={(event) => {
          event.currentTarget.dispatchEvent(
            new Event(AutoScrollSuspendEventName, { bubbles: true })
          )
          setExpanded((value) => !value)
        }}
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
              <pre className={styles.thinkingPlainText}>
                {isStreaming
                  ? renderStreamingThinkingText(visibleDisplayText, animatedTextStartIndex)
                  : displayText}
              </pre>
              {canTranslate ? (
                <div className={styles.thinkingTranslateRow}>
                  <button
                    type="button"
                    className={styles.thinkingTranslateButton}
                    disabled={isTranslating}
                    title={translateButtonLabel}
                    onClick={() => {
                      void handleTranslate()
                    }}
                  >
                    <GlobeHemisphereWestIcon size={13} aria-hidden="true" />
                    <span>
                      {isTranslating ? t('chat.thinkingTranslating') : translateButtonLabel}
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

export const ThinkingBlock = memo(ThinkingBlockInner)
ThinkingBlock.displayName = 'ThinkingBlock'

function readCodeLanguage(className: unknown): string {
  if (!isString(className)) return ''

  return className.match(CodeLanguageClassPattern)?.[1]?.toLowerCase() ?? ''
}

function readCodeText(children: unknown): string {
  return isString(children) ? children : ''
}

function openUrlInExternalBrowser(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer')
}

function isPrimaryPointerClick(event: React.MouseEvent<HTMLElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

function MarkdownExternalOpenButton({
  label,
  url,
}: {
  label: string
  url: string
}): ReactElement {
  return (
    <IconButton
      label={label}
      size={16}
      className={styles.markdownExternalOpenButton}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        openUrlInExternalBrowser(url)
      }}
    >
      <ArrowSquareOutIcon className={styles.markdownExternalOpenIcon} aria-hidden />
    </IconButton>
  )
}

function readCssPixelValue(value: string): number {
  const parsed = Number.parseFloat(value)

  return Number.isFinite(parsed) ? parsed : 0
}

function measureRenderedCodeBlockLines(container: Nullable<HTMLDivElement>): Nullable<number> {
  const body = container?.querySelector<HTMLElement>('[data-streamdown="code-block-body"]')
  if (!body || body.scrollHeight <= 0) return null

  const computedStyle = window.getComputedStyle(body)
  const lineHeight = readCssPixelValue(computedStyle.lineHeight)
  const fontSize = readCssPixelValue(computedStyle.fontSize)
  const effectiveLineHeight = lineHeight > 0 ? lineHeight : Math.max(fontSize * 1.62, 1)
  const verticalPadding =
    readCssPixelValue(computedStyle.paddingTop) + readCssPixelValue(computedStyle.paddingBottom)
  const contentHeight = Math.max(0, body.scrollHeight - verticalPadding)

  return Math.max(1, Math.ceil(contentHeight / effectiveLineHeight))
}

function ExpandableCodeBlockFrame({
  children,
  code,
}: {
  children: ReactElement
  code: string
}): ReactElement {
  const { t } = useI18n()
  const codeBlockRef = useRef<HTMLDivElement>(null)
  const [expansionState, setExpansionState] = useState<ExpandableCodeBlockState>(() => ({
    code,
    visibleLines: EXPANDABLE_CODE_BLOCK_INITIAL_VISIBLE_LINES,
    measuredTotalLines: null,
  }))
  const totalLines = useMemo(() => countCodeBlockLines(code), [code])
  const stateMatchesCode = expansionState.code === code
  const visibleLines = stateMatchesCode
    ? expansionState.visibleLines
    : EXPANDABLE_CODE_BLOCK_INITIAL_VISIBLE_LINES
  const measuredTotalLines = stateMatchesCode ? expansionState.measuredTotalLines : null

  useLayoutEffect(() => {
    const nextMeasuredTotalLines = measureRenderedCodeBlockLines(codeBlockRef.current)
    setExpansionState((current) => {
      const currentMatchesCode = current.code === code
      const currentVisibleLines = currentMatchesCode
        ? current.visibleLines
        : EXPANDABLE_CODE_BLOCK_INITIAL_VISIBLE_LINES
      const currentMeasuredTotalLines = currentMatchesCode ? current.measuredTotalLines : null
      if (
        currentMatchesCode &&
        currentVisibleLines === visibleLines &&
        currentMeasuredTotalLines === nextMeasuredTotalLines
      ) return current

      return {
        code,
        visibleLines,
        measuredTotalLines: nextMeasuredTotalLines,
      }
    })
  }, [code, visibleLines])
  const setVisibleLines = useCallback(
    (nextVisibleLines: number): void => {
      setExpansionState((current) => ({
        code,
        visibleLines: nextVisibleLines,
        measuredTotalLines: current.code === code ? current.measuredTotalLines : null,
      }))
    },
    [code]
  )

  const collapsed = shouldCollapseCodeBlock({ measuredTotalLines, totalLines, visibleLines })
  const showCollapseButton = shouldShowCodeBlockCollapseButton({
    measuredTotalLines,
    totalLines,
    visibleLines,
  })
  const nextVisibleLines = getNextVisibleCodeBlockLines({
    measuredTotalLines,
    totalLines,
    visibleLines,
  })
  const style = {
    '--chat-code-block-visible-height': `${visibleLines * 1.62 + 1.4}em`,
  } as React.CSSProperties & Record<'--chat-code-block-visible-height', string>

  return (
    <div
      ref={codeBlockRef}
      className={styles.expandableCodeBlock}
      data-collapsed={collapsed}
      style={style}
    >
      {children}
      {collapsed ? (
        <button
          type="button"
          className={styles.expandableCodeBlockOverlay}
          aria-expanded="false"
          aria-label={t('chat.codeBlockExpand')}
          title={t('chat.codeBlockExpand')}
          onClick={() => setVisibleLines(nextVisibleLines)}
        >
          <span className={styles.expandableCodeBlockButton} aria-hidden="true">
            <CaretDoubleDownIcon size={18} weight="bold" />
          </span>
        </button>
      ) : null}
      {showCollapseButton ? (
        <div className={styles.expandableCodeBlockCollapseSlot}>
          <button
            type="button"
            className={styles.expandableCodeBlockCollapseButton}
            aria-expanded="true"
            aria-label={t('chat.codeBlockCollapse')}
            title={t('chat.codeBlockCollapse')}
            onClick={() => setVisibleLines(EXPANDABLE_CODE_BLOCK_INITIAL_VISIBLE_LINES)}
          >
            <CaretDoubleUpIcon size={18} weight="bold" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  )
}

function MarkdownPreWithExpandableCode({
  children,
}: React.ComponentPropsWithoutRef<'pre'>): ReactElement {
  if (!React.isValidElement(children)) return <>{children}</>

  const childElement = children as React.ReactElement<Record<string, unknown>>
  const childProps = children.props as {
    children?: unknown
    className?: unknown
  }
  const language = readCodeLanguage(childProps.className)
  const blockChild = React.cloneElement(childElement, {
    'data-block': 'true',
  })

  if (NonExpandableCodeBlockLanguages.has(language)) return blockChild

  return (
    <ExpandableCodeBlockFrame code={readCodeText(childProps.children)}>
      {blockChild}
    </ExpandableCodeBlockFrame>
  )
}

// eslint-disable-next-line unused-imports/no-unused-vars -- kept as a local fallback while markdown components migrate to hook-owned assembly.
function useBaseMarkdownComponents({
  onOpenBrowserLink,
  onOpenWorkspacePath,
  externalOpenLabel = 'Open in external browser',
}: {
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  externalOpenLabel?: string
}): StreamdownComponents {
  return useMemo(() => {
    const baseMarkdownComponents: StreamdownComponents = {}
    baseMarkdownComponents.pre = MarkdownPreWithExpandableCode as StreamdownComponents['pre']
    baseMarkdownComponents.code = (({
      children,
      className,
      ...props
    }: React.ComponentPropsWithoutRef<'code'>): ReactElement => {
      const language = readCodeLanguage(className)
      const filePath = !language
        ? normalizeMessageMarkdownFileReference(readCodeText(children))
        : null

      if (!filePath || !onOpenWorkspacePath) return (
          <code className={className} {...props}>
            {children}
          </code>
        )

      return (
        <Link
          href={filePath}
          className={styles.markdownFileLink}
          onClick={(event) => {
            if (!isPrimaryPointerClick(event)) return

            event.preventDefault()
            void onOpenWorkspacePath(filePath)
          }}
        >
          {children}
        </Link>
      )
    }) as StreamdownComponents['code']

    if (onOpenBrowserLink || onOpenWorkspacePath) {
      baseMarkdownComponents.a = (({
        href,
        onClick,
        rel,
        target,
        ...props
      }: React.ComponentPropsWithoutRef<'a'>): ReactElement => {
        const link = isString(href) ? href : ''
        const linkTarget = resolveMessageMarkdownHrefTarget(link)
        const shouldOpenInBrowser = linkTarget.kind === 'web' && !!onOpenBrowserLink
        const shouldOpenExternally = linkTarget.kind === 'external-protocol'

        if (linkTarget.kind === 'workspace-file' && onOpenWorkspacePath) return (
            <Link
              href={href}
              className={styles.markdownFileLink}
              {...props}
              onClick={(event) => {
                onClick?.(event)
                if (event.defaultPrevented || !isPrimaryPointerClick(event)) return

                event.preventDefault()
                void onOpenWorkspacePath(linkTarget.path)
              }}
            />
          )

        if (linkTarget.kind === 'web') return (
            <span className={styles.markdownWebLinkGroup}>
              <Link
                href={href}
                className={styles.markdownWebLink}
                {...props}
                rel={rel}
                target={target}
                onClick={(event) => {
                  onClick?.(event)
                  if (event.defaultPrevented || !shouldOpenInBrowser || !isPrimaryPointerClick(event)) return

                  event.preventDefault()
                  void onOpenBrowserLink?.(linkTarget.url)
                }}
              />
              <MarkdownExternalOpenButton label={externalOpenLabel} url={linkTarget.url} />
            </span>
          )

        return (
          <Link
            href={href}
            className={styles.markdownWebLink}
            external={shouldOpenExternally}
            {...props}
            {...(shouldOpenExternally ? {} : { rel, target })}
            onClick={(event) => {
              onClick?.(event)
              if (event.defaultPrevented || !shouldOpenInBrowser || !isPrimaryPointerClick(event)) return

              event.preventDefault()
              void onOpenBrowserLink?.(link)
            }}
          />
        )
      }) as StreamdownComponents['a']
    }

    return baseMarkdownComponents
  }, [externalOpenLabel, onOpenBrowserLink, onOpenWorkspacePath])
}

function MessageStreamdownInner({
  text,
  isStreaming,
  components,
}: {
  text: string
  isStreaming: boolean
  components: StreamdownComponents
}): ReactElement {
  return (
    <Streamdown
      mode={resolveStreamdownMarkdownMode({ isStreaming })}
      isAnimating={false}
      animated={false}
      plugins={STREAMDOWN_MARKDOWN_PLUGINS}
      linkSafety={STREAMDOWN_MARKDOWN_LINK_SAFETY}
      controls={STREAMDOWN_MARKDOWN_CONTROLS}
      className={MESSAGE_STREAMDOWN_CLASS_NAME}
      components={components}
    >
      {text}
    </Streamdown>
  )
}

const MessageStreamdown = memo(MessageStreamdownInner)
MessageStreamdown.displayName = 'MessageStreamdown'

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

function MessageStatusMarkerInner({ marker }: { marker: ChatMessageRunMarker }): ReactElement {
  const { t } = useI18n()
  const meta = getRunMarkerMeta(marker, t)
  const tooltip = meta.turnLabel ? `${meta.label}\n${meta.turnLabel}` : meta.label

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
      <span className={cx('statusMarker', meta.toneClass)} aria-label={tooltip}>
        {meta.icon}
      </span>
    </BubbleTooltip>
  )
}

const MessageStatusMarker = memo(MessageStatusMarkerInner)
MessageStatusMarker.displayName = 'MessageStatusMarker'

function MessageMarkdownBlockInner({
  block,
  tailMarker,
  onOpenBrowserLink,
  onOpenWorkspacePath,
}: {
  block: TextBlock
  tailMarker?: LooseOptional<ChatMessageRunMarker>
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
}): Nullable<ReactElement> {
  const { t } = useI18n()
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

  const tailMarkerNode = useMemo(
    () => (tailMarker ? <MessageStatusMarker marker={tailMarker} /> : null),
    [tailMarker]
  )
  const streamdownText = useMemo(() => prepareStreamdownMarkdownText(block.text), [block.text])
  const components = useMessageMarkdownComponents(
    streamdownText,
    tailMarkerNode,
    onOpenBrowserLink,
    onOpenWorkspacePath,
    t('browser.openExternal'),
    optionalWhen(tailMarker, tailUiSlotRef),
    { isStreaming: false }
  )

  if (block.text.isBlank) return null

  return (
    <div className={cx('markdownContent', block.tone === 'error' && 'markdownError')}>
      <MessageStreamdown text={streamdownText} isStreaming={false} components={components} />
    </div>
  )
}

export const MessageMarkdownBlock = memo(MessageMarkdownBlockInner)
MessageMarkdownBlock.displayName = 'MessageMarkdownBlock'

function StreamingTextBlockInner({
  block,
  animateText,
  revealKey,
  tailMarker,
  onOpenBrowserLink,
  onOpenWorkspacePath,
}: {
  block: TextBlock
  animateText: boolean
  revealKey: string
  tailMarker?: LooseOptional<ChatMessageRunMarker>
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
}): Nullable<ReactElement> {
  const { t } = useI18n()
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

  const tailMarkerNode = useMemo(
    () => (tailMarker ? <MessageStatusMarker marker={tailMarker} /> : null),
    [tailMarker]
  )
  const targetStreamdownText = useMemo(() => prepareStreamdownMarkdownText(block.text), [block.text])
  const visibleStreamdownText = useStreamingRevealDisplayText({
    targetText: targetStreamdownText,
    isStreaming: animateText,
    revealKey,
    rememberVisibleText: animateText,
  })
  const streamdownText = visibleStreamdownText
  const components = useMessageMarkdownComponents(
    streamdownText,
    tailMarkerNode,
    onOpenBrowserLink,
    onOpenWorkspacePath,
    t('browser.openExternal'),
    optionalWhen(tailMarker, tailUiSlotRef),
    { isStreaming: animateText }
  )

  if (block.text.isBlank) return null

  return (
    <div className={styles.streamingMarkdownStack}>
      <div className={cx('markdownContent', 'streamingMarkdownChunk')}>
        <MessageStreamdown
          text={streamdownText}
          isStreaming={animateText}
          components={components}
        />
      </div>
    </div>
  )
}

export const StreamingTextBlock = memo(StreamingTextBlockInner)
StreamingTextBlock.displayName = 'StreamingTextBlock'
