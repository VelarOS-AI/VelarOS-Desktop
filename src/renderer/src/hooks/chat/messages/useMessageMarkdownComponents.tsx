import React, {
  type ReactElement,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ArrowSquareOutIcon,
  CaretDoubleDownIcon,
  CaretDoubleUpIcon,
  PlayIcon,
} from '@phosphor-icons/react'
import { type Components as StreamdownComponents } from 'streamdown'

import type { HtmlArtifactBlock as HtmlArtifactContentBlock } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Link } from '@velaros/ui/primitives/display/Link'

import { HtmlArtifactBlock } from '@components/chat/conversation/artifacts/HtmlArtifactBlock'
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
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

/** 预留槽位，确保运行标记只挂到一个行内容节点上。 */
export type MarkdownTailUiSlot = { consumed: boolean }

const TailMarkerEligibleTags = ['p', 'li', 'h1', 'h2', 'h3', 'h4'] as const
const CodeLanguageClassPattern = /(?:^|\s)language-([^\s]+)/u
const NonExpandableCodeBlockLanguages = new Set(['mermaid'])
const RenderableHtmlCodeBlockLanguages = new Set(['html', 'htm'])
const ListItemTailChildNodeTypes = new Set(['paragraph', 'heading'])

interface ExpandableCodeBlockState {
  code: string
  visibleLines: number
  measuredTotalLines: Nullable<number>
}

function isTailMarkdownNode(node: unknown, sourceText: string): boolean {
  if (!node || !isObject(node)) return false

  const position = (node as Record<string, unknown>).position
  const end = optionalWhenLazy(
    position && isObject(position),
    () => (position as Record<string, unknown>).end
  )
  const endOffset = optionalWhenLazy(
    end && isObject(end),
    () => (end as Record<string, unknown>).offset
  )

  return isNumber(endOffset) && endOffset >= sourceText.trimEnd().length
}

function shouldDeferListItemTailMarkerToChild(node: unknown, sourceText: string): boolean {
  if (!node || !isObject(node)) return false

  const children = (node as Record<string, unknown>).children
  if (!isArray(children)) return false

  return children.some((child) => {
    if (!child || !isObject(child)) return false

    const type = (child as Record<string, unknown>).type
    return isString(type) && ListItemTailChildNodeTypes.has(type) && isTailMarkdownNode(child, sourceText)
  })
}

function readCodeLanguage(className: unknown): string {
  if (!isString(className)) return ''

  return className.match(CodeLanguageClassPattern)?.[1]?.toLowerCase() ?? ''
}

function readCodeText(children: unknown): string {
  return isString(children) ? children : ''
}

function isRenderableHtmlCodeBlockLanguage(language: string): boolean {
  return RenderableHtmlCodeBlockLanguages.has(language)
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

function RenderableHtmlCodeBlockFrame({
  children,
  code,
  isStreaming,
}: {
  children: ReactElement
  code: string
  isStreaming: boolean
}): ReactElement {
  const { t } = useI18n()
  const reactId = useId()
  const [showHtmlPreview, setShowHtmlPreview] = useState(false)
  const artifactId = useMemo(
    () => `markdown-html-code-${reactId.replace(/[^a-zA-Z0-9_-]+/gu, '-')}`,
    [reactId]
  )
  const block = useMemo<HtmlArtifactContentBlock>(
    () => ({
      type: 'html-artifact',
      artifactId,
      title: t('chat.htmlArtifactDefaultTitle'),
      html: code,
      protocolText: code,
      isStreaming: false,
    }),
    [artifactId, code, t]
  )

  if (showHtmlPreview) return <HtmlArtifactBlock block={block} />

  return (
    <ExpandableCodeBlockFrame code={code} isStreaming={isStreaming}>
      <>
        {children}
        {!isStreaming ? (
          <IconButton
            label={t('chat.codeBlockRenderHtml')}
            size="icon-sm"
            variant="outline"
            className={styles.htmlCodeBlockRenderButton}
            onClick={() => setShowHtmlPreview(true)}
          >
            <PlayIcon size={14} aria-hidden="true" />
          </IconButton>
        ) : null}
      </>
    </ExpandableCodeBlockFrame>
  )
}

function ExpandableCodeBlockFrame({
  children,
  code,
  isStreaming = false,
}: {
  children: ReactElement
  code: string
  isStreaming?: boolean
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

  const collapsed = shouldCollapseCodeBlock({
    isStreaming,
    measuredTotalLines,
    totalLines,
    visibleLines,
  })
  const showCollapseButton = shouldShowCodeBlockCollapseButton({
    isStreaming,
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
  isStreaming = false,
}: React.ComponentPropsWithoutRef<'pre'> & { isStreaming?: boolean }): ReactElement {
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

  if (isRenderableHtmlCodeBlockLanguage(language)) {
    return (
      <RenderableHtmlCodeBlockFrame
        code={readCodeText(childProps.children)}
        isStreaming={isStreaming}
      >
        {blockChild}
      </RenderableHtmlCodeBlockFrame>
    )
  }

  return (
    <ExpandableCodeBlockFrame code={readCodeText(childProps.children)} isStreaming={isStreaming}>
      {blockChild}
    </ExpandableCodeBlockFrame>
  )
}

function useBaseMarkdownComponents({
  isStreaming = false,
  onOpenBrowserLink,
  onOpenWorkspacePath,
  externalOpenLabel = 'Open in external browser',
}: {
  isStreaming?: boolean
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  externalOpenLabel?: string
}): StreamdownComponents {
  return useMemo(() => {
    const baseMarkdownComponents: StreamdownComponents = {}
    baseMarkdownComponents.pre = ((props: React.ComponentPropsWithoutRef<'pre'>) => (
      <MarkdownPreWithExpandableCode {...props} isStreaming={isStreaming} />
    )) as StreamdownComponents['pre']
    baseMarkdownComponents.inlineCode = (({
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
          data-streamdown="link"
          onClick={(event) => {
            if (!isPrimaryPointerClick(event)) return

            event.preventDefault()
            void onOpenWorkspacePath(filePath)
          }}
        >
          {children}
        </Link>
      )
    }) as StreamdownComponents['inlineCode']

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
              data-streamdown="link"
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
  }, [externalOpenLabel, isStreaming, onOpenBrowserLink, onOpenWorkspacePath])
}

export function useMessageMarkdownComponents(
  sourceText: string,
  tailNode?: LooseOptional<ReactElement>,
  onOpenBrowserLink?: (url: string) => void | Promise<void>,
  onOpenWorkspacePath?: (path: string) => unknown,
  externalOpenLabel = 'Open in external browser',
  tailUiSlotRef?: React.RefObject<Nullable<MarkdownTailUiSlot>>,
  options?: { isStreaming?: boolean }
): StreamdownComponents {
  const baseMarkdownComponents = useBaseMarkdownComponents({
    isStreaming: !!options?.isStreaming,
    onOpenBrowserLink,
    onOpenWorkspacePath,
    externalOpenLabel,
  })

  return useMemo(() => {
    if (!tailNode) return baseMarkdownComponents

    const tailAwareEntries: Record<string, unknown> = {}
    for (const tag of TailMarkerEligibleTags) {
      tailAwareEntries[tag] = (
        { node, children, ...props }: React.HTMLAttributes<HTMLElement> & { node?: unknown }
      ) => {
          const atTail = isTailMarkdownNode(node, sourceText)
          const tailUiSlot = toNullable(tailUiSlotRef?.current)
          let showTail = false
          if (tailUiSlot) {
            if (
              atTail &&
              !tailUiSlot.consumed &&
              !(tag === 'li' && shouldDeferListItemTailMarkerToChild(node, sourceText))
            ) {
              tailUiSlot.consumed = true
              showTail = true
            }
          } else {
            showTail =
              atTail && !(tag === 'li' && shouldDeferListItemTailMarkerToChild(node, sourceText))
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
        }
    }

    return {
      ...baseMarkdownComponents,
      ...tailAwareEntries,
    } as StreamdownComponents
  }, [baseMarkdownComponents, sourceText, tailNode, tailUiSlotRef])
}
