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
  GlobeHemisphereWestIcon,
} from '@phosphor-icons/react'
import { type Components as StreamdownComponents, Streamdown } from 'streamdown'

import {
  countCodeBlockLines,
  EXPANDABLE_CODE_BLOCK_INITIAL_VISIBLE_LINES,
  getNextVisibleCodeBlockLines,
  shouldCollapseCodeBlock,
  shouldShowCodeBlockCollapseButton,
} from '@velaros/conversation-ui/markdown/expandableCodeBlock.utils'
import { activateMarkdownTailMarker } from '@velaros/conversation-ui/markdown/markdownTailMarker.utils'
import {
  normalizeMessageMarkdownFileReference,
  resolveMessageMarkdownHrefTarget,
} from '@velaros/conversation-ui/markdown/messageMarkdownLinks.utils'
import {
  resolveStreamdownMarkdownMode,
  STREAMDOWN_MARKDOWN_CONTROLS,
  STREAMDOWN_MARKDOWN_LINK_SAFETY,
  STREAMDOWN_MARKDOWN_PLUGINS,
} from '@velaros/conversation-ui/markdown/streamdownMarkdown.config'
import { prepareStreamdownMarkdownText } from '@velaros/conversation-ui/markdown/streamdownMarkdownSource.utils'
import { isBlank,isPresent, isString } from '@velaros/core'
import type { TextBlock, ThinkingBlock as ThinkingContentBlock } from '@velaros/core/types'
import { StyleUtils } from '@velaros/ui'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Link } from '@velaros/ui/primitives/display/Link'

import { MessageStatusMarker } from '@components/chat/conversation/bubbles/MessageStatusMarker'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import type { ChatMessageRunMarker } from '@hooks/chat'
import { useMessageMarkdownComponents } from '@hooks/chat/messages/useMessageMarkdownComponents'
import { useDisclosurePresence } from '@hooks/ui/useDisclosurePresence'
import {
  getStreamingThinkingDisplayText,
  getThinkingBlockDisplayText,
  getThinkingTranslationButtonKind,
  shouldAutoTranslateThinkingBlock,
} from '@utils/chat/thinkingTranslation.utils'
import { AutoScrollSuspendEventName } from '@utils/dom/scrollBehavior.utils'
import { useI18n } from '@/i18n'

import styles from '../bubbles/MessageBubble.module.css'

const cx = StyleUtils.bindCx(styles)
const MESSAGE_STREAMDOWN_CLASS_NAME = 'space-y-0'
const CodeLanguageClassPattern = /(?:^|\s)language-([^\s]+)/u
const NonExpandableCodeBlockLanguages = new Set(['mermaid'])
const MaxThinkingAnimatedTextKeys = 500
const ThinkingAnimatedTextLengthByKey = new Map<string, number>()

interface ExpandableCodeBlockState {
  code: string
  visibleLines: number
  measuredTotalLines: Nullable<number>
}

function countDisplayCharacters(text: string): number {
  return Array.from(text).length
}

function rememberThinkingAnimatedTextLength(blockKey: string, textLength: number): void {
  const previousLength = ThinkingAnimatedTextLengthByKey.get(blockKey)
  if (isPresent(previousLength)) {
    if (textLength > previousLength) {
      ThinkingAnimatedTextLengthByKey.set(blockKey, textLength)
    }
    return
  }

  if (ThinkingAnimatedTextLengthByKey.size >= MaxThinkingAnimatedTextKeys) {
    const oldestKey = ThinkingAnimatedTextLengthByKey.keys().next().value
    if (isString(oldestKey)) {
      ThinkingAnimatedTextLengthByKey.delete(oldestKey)
    }
  }
  ThinkingAnimatedTextLengthByKey.set(blockKey, textLength)
}

function renderStreamingThinkingText(
  text: string,
  animatedTextStartIndex: number
): React.ReactNode {
  const characters = Array.from(text)
  const normalizedStartIndex = Math.max(0, Math.min(animatedTextStartIndex, characters.length))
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

/**
 * 思考块新增字符的进场动画起点：只对「本组件观察到之后新追加」的字符做淡入。
 *
 * 屏显节奏的唯一权威是状态层的 ChatStreamPacer（思考/正文/工具单 FIFO 按到达顺序逐帧吐），
 * 组件不再维护落后于状态的影子揭示文本——这里只算 CSS 进场动画从哪个字符开始。
 * 首次观察（含切会话/重挂载时已积累的长文）一律视为已揭示，避免整段文字齐刷刷补动画；
 * module 级 Map 记住每个块已动画过的长度，重挂载 / StrictMode 双调用不重放。
 */
function useStreamingThinkingAnimationStartIndex({
  isStreaming,
  blockKey,
  text,
}: {
  isStreaming: boolean
  blockKey: string
  text: string
}): number {
  const textLength = useMemo(() => countDisplayCharacters(text), [text])
  const animatedTextStartIndex = useMemo(() => {
    if (!isStreaming) return textLength

    const rememberedLength = ThinkingAnimatedTextLengthByKey.get(blockKey)
    return isPresent(rememberedLength) ? Math.min(rememberedLength, textLength) : textLength
  }, [blockKey, isStreaming, textLength])

  useLayoutEffect(() => {
    if (!isStreaming) return

    rememberThinkingAnimatedTextLength(blockKey, textLength)
  }, [blockKey, isStreaming, textLength])

  return animatedTextStartIndex
}

function ThinkingBlockInner({
  block,
  isStreaming = false,
  autoCollapse = false,
  messageId,
  blockIndex,
  onTranslateThinkingBlock,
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
  const blockKey = `${messageId}:${blockIndex ?? 'thinking'}:${block.streamId ?? 'stream'}`
  const animatedTextStartIndex = useStreamingThinkingAnimationStartIndex({
    isStreaming,
    blockKey,
    text: displayText,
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
    )
      return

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

  if (isBlank(displayText)) return null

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
                  ? renderStreamingThinkingText(displayText, animatedTextStartIndex)
                  : displayText}
              </pre>
              {canTranslate && (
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
                  {!!translateError && (
                    <span className={styles.thinkingTranslateError}>{translateError}</span>
                  )}
                </div>
              )}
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

function MarkdownExternalOpenButton({ label, url }: { label: string; url: string }): ReactElement {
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
      )
        return current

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
      {collapsed && (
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
      )}
      {showCollapseButton && (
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
      )}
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
      const codeProps = props as React.ComponentPropsWithoutRef<'code'> & {
        'data-block'?: unknown
      }
      const renderCode = (content: React.ReactNode): ReactElement => (
        <code className={className} {...props}>
          {content}
        </code>
      )

      if (codeProps['data-block'] || !filePath || !onOpenWorkspacePath) return renderCode(children)

      return renderCode(
        <Link
          href={filePath}
          className={styles.markdownFileLink}
          data-tour-id="chat-result-link"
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

        if (linkTarget.kind === 'workspace-file' && onOpenWorkspacePath)
          return (
            <Link
              href={href}
              className={styles.markdownFileLink}
              data-tour-id="chat-result-link"
              {...props}
              onClick={(event) => {
                onClick?.(event)
                if (event.defaultPrevented || !isPrimaryPointerClick(event)) return

                event.preventDefault()
                void onOpenWorkspacePath(linkTarget.path)
              }}
            />
          )

        if (linkTarget.kind === 'web')
          return (
            <span className={styles.markdownWebLinkGroup}>
              <Link
                href={href}
                className={styles.markdownWebLink}
                data-tour-id="chat-result-link"
                {...props}
                rel={rel}
                target={target}
                onClick={(event) => {
                  onClick?.(event)
                  if (
                    event.defaultPrevented ||
                    !shouldOpenInBrowser ||
                    !isPrimaryPointerClick(event)
                  )
                    return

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
            data-tour-id="chat-result-link"
            external={shouldOpenExternally}
            {...props}
            {...(shouldOpenExternally ? {} : { rel, target })}
            onClick={(event) => {
              onClick?.(event)
              if (event.defaultPrevented || !shouldOpenInBrowser || !isPrimaryPointerClick(event))
                return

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
  const markdownContentRef = useRef<HTMLDivElement>(null)
  const streamdownText = useMemo(() => prepareStreamdownMarkdownText(block.text), [block.text])
  const tailMarkerNode = useMemo(
    () => (tailMarker ? <MessageStatusMarker marker={tailMarker} /> : null),
    [tailMarker]
  )
  const components = useMessageMarkdownComponents(
    onOpenBrowserLink,
    onOpenWorkspacePath,
    t('browser.openExternal'),
    { isStreaming: false, tailNode: tailMarkerNode }
  )

  useLayoutEffect(() => {
    activateMarkdownTailMarker({
      container: markdownContentRef.current,
      inlineSlotSelector: `.${styles.markdownTailMarkerSlot}`,
      fallbackSlotSelector: `.${styles.markdownTailMarkerFallbackSlot}`,
    })
  }, [streamdownText, tailMarker])

  if (isBlank(block.text)) return null

  return (
    <div
      ref={markdownContentRef}
      className={cx(
        'markdownContent',
        !!tailMarker && 'markdownContentWithTailMarker',
        block.tone === 'error' && 'markdownError'
      )}
    >
      <MessageStreamdown text={streamdownText} isStreaming={false} components={components} />
      {!!tailMarkerNode && (
        <span className={styles.markdownTailMarkerFallbackSlot}>{tailMarkerNode}</span>
      )}
    </div>
  )
}

export const MessageMarkdownBlock = memo(MessageMarkdownBlockInner)
MessageMarkdownBlock.displayName = 'MessageMarkdownBlock'

function StreamingTextBlockInner({
  block,
  animateText,
  isMessageStreaming,
  tailMarker,
  onOpenBrowserLink,
  onOpenWorkspacePath,
}: {
  block: TextBlock
  animateText: boolean
  isMessageStreaming: boolean
  tailMarker?: LooseOptional<ChatMessageRunMarker>
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
}): Nullable<ReactElement> {
  const { t } = useI18n()
  const markdownContentRef = useRef<HTMLDivElement>(null)
  // 直接渲染状态层文本:打字节奏由 ChatStreamPacer 单点起搏,组件不再叠加第二层揭示动画。
  const streamdownText = useMemo(() => prepareStreamdownMarkdownText(block.text), [block.text])
  const visibleTailMarker = isMessageStreaming ? null : tailMarker
  const tailMarkerNode = useMemo(
    () => (visibleTailMarker ? <MessageStatusMarker marker={visibleTailMarker} /> : null),
    [visibleTailMarker]
  )
  const components = useMessageMarkdownComponents(
    onOpenBrowserLink,
    onOpenWorkspacePath,
    t('browser.openExternal'),
    { isStreaming: animateText, tailNode: tailMarkerNode }
  )

  useLayoutEffect(() => {
    activateMarkdownTailMarker({
      container: markdownContentRef.current,
      inlineSlotSelector: `.${styles.markdownTailMarkerSlot}`,
      fallbackSlotSelector: `.${styles.markdownTailMarkerFallbackSlot}`,
    })
  }, [streamdownText, visibleTailMarker])

  if (isBlank(block.text)) return null

  return (
    <div className={styles.streamingMarkdownStack}>
      <div
        ref={markdownContentRef}
        className={cx(
          'markdownContent',
          'streamingMarkdownChunk',
          !!visibleTailMarker && 'markdownContentWithTailMarker'
        )}
      >
        <MessageStreamdown
          text={streamdownText}
          isStreaming={animateText}
          components={components}
        />
        {!!tailMarkerNode && (
          <span className={styles.markdownTailMarkerFallbackSlot}>{tailMarkerNode}</span>
        )}
      </div>
    </div>
  )
}

export const StreamingTextBlock = memo(StreamingTextBlockInner)
StreamingTextBlock.displayName = 'StreamingTextBlock'
