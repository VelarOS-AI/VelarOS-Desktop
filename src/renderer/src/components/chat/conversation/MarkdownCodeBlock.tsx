import React, { useMemo, useState } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react'
import {
  createElement,
  Prism as SyntaxHighlighter,
  type SyntaxHighlighterProps,
} from 'react-syntax-highlighter'
import { oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'
import { CopyButton } from '@/components/ui'
import { useIntersectionObserver } from '@/hooks/ui/useIntersectionObserver'
import { useI18n } from '@/i18n'
import { getMarkdownBlockPresentation } from '@/utils/markdownBlockPresentation.utils'
import styles from '@/styles/MarkdownCodeBlock.module.css'
import { MarkdownPlainTextBlock } from './MarkdownPlainTextBlock'

interface MarkdownCodeBlockProps extends React.ComponentPropsWithoutRef<'code'> {
  inline?: boolean
  block?: boolean
  node?: unknown
  formatPathForDisplay?: (path: string) => string
}

type HighlightRendererProps = Parameters<NonNullable<SyntaxHighlighterProps['renderer']>>[0]
type HighlightRendererNode = HighlightRendererProps['rows'][number]

const BLOCK_CODE_THEME: NonNullable<SyntaxHighlighterProps['style']> = {
  ...oneLight,
  'pre[class*="language-"]': {
    ...oneLight['pre[class*="language-"]'],
    margin: 0,
    padding: 0,
    background: 'transparent',
    color: '#111827',
    textShadow: 'none',
  },
  'code[class*="language-"]': {
    ...oneLight['code[class*="language-"]'],
    background: 'transparent',
    color: '#111827',
    textShadow: 'none',
    fontFamily: 'inherit',
  },
}

function extractLanguage(className?: string): string | null {
  if (!className) {
    return null
  }

  const match = className.match(/language-([a-z0-9#+.-]+)/i)
  return match?.[1]?.toLowerCase() ?? null
}

function stripLineBreaks(node: HighlightRendererNode): HighlightRendererNode {
  if (node.type === 'text') {
    return {
      ...node,
      value: typeof node.value === 'string' ? node.value.replace(/\n/g, '') : node.value,
    }
  }

  if (!node.children?.length) {
    return node
  }

  const children = node.children

  return {
    ...node,
    children: children.map((child) => stripLineBreaks(child)),
  }
}

function hasVisibleContent(node: HighlightRendererNode): boolean {
  if (node.type === 'text') {
    return String(node.value ?? '').replace(/\n/g, '').length > 0
  }

  return node.children?.some(hasVisibleContent) ?? false
}

function renderHighlightedLines({
  rows,
  stylesheet,
  useInlineStyles,
}: HighlightRendererProps): React.ReactNode {
  const lineNumberColumnStyle = {
    '--line-number-column': `calc(${Math.max(String(rows.length).length, 2)}ch + 1.5rem)`,
  } as React.CSSProperties

  return rows.map((row, index) => {
    const normalizedRow = stripLineBreaks(row)
    const segments = normalizedRow.children ?? [normalizedRow]
    const hasCodeContent = segments.some(hasVisibleContent)

    return (
      <span key={`line-${index + 1}`} className={styles.codeLine} style={lineNumberColumnStyle}>
        <span className={styles.lineNumber} aria-hidden="true">
          {index + 1}
        </span>
        <span className={styles.lineText}>
          {hasCodeContent
            ? segments.map((segment, segmentIndex) =>
                createElement({
                  node: segment,
                  stylesheet,
                  useInlineStyles,
                  key: `segment-${index + 1}-${segmentIndex}`,
                })
              )
            : ' '}
        </span>
      </span>
    )
  })
}

export function MarkdownCodeBlock({
  inline,
  block = false,
  className,
  children,
  formatPathForDisplay,
  node: _node,
  ...props
}: MarkdownCodeBlockProps): React.ReactElement {
  const { t } = useI18n()
  const [isExpanded, setIsExpanded] = useState(false)
  const { ref, isIntersecting } = useIntersectionObserver<HTMLDivElement>({
    rootMargin: '720px 0px',
  })
  const code = useMemo(() => String(children ?? '').replace(/\n$/, ''), [children])
  const language = extractLanguage(className)
  const isBlock = block || inline === false
  const lineCount = useMemo(() => (code ? code.split('\n').length : 1), [code])

  if (!isBlock) {
    return (
      <code className={styles.inlineCode} {...props}>
        {children}
      </code>
    )
  }

  const presentation = getMarkdownBlockPresentation({ code, language })

  if (presentation !== 'code') {
    const value = presentation === 'path' ? code.trim() : code

    return (
      <MarkdownPlainTextBlock
        kind={presentation}
        value={value}
        formatPathForDisplay={formatPathForDisplay}
        className={className}
        {...props}
      />
    )
  }

  const codeContent = isIntersecting ? (
    <div className={styles.scroller}>
      <CopyButton
        value={code}
        label={t('chat.codeBlockCopy')}
        copiedLabel={t('chat.codeBlockCopied')}
        className={styles.contentCopyButton}
      />
      <SyntaxHighlighter
        language={language ?? 'text'}
        style={BLOCK_CODE_THEME}
        wrapLines
        renderer={renderHighlightedLines}
        customStyle={{ margin: 0, padding: 0, background: 'transparent' }}
        codeTagProps={{ ...props, className: styles.codeBody }}
      >
        {code}
      </SyntaxHighlighter>
    </div>
  ) : (
    <div className={styles.scroller}>
      <CopyButton
        value={code}
        label={t('chat.codeBlockCopy')}
        copiedLabel={t('chat.codeBlockCopied')}
        className={styles.contentCopyButton}
      />
      <pre className={styles.plainCode}>
        <code {...props}>{code}</code>
      </pre>
    </div>
  )

  return (
    <div ref={ref} className={`${styles.root} ${isExpanded ? styles.expanded : styles.collapsed}`}>
      <div className={styles.header}>
        <button
          type="button"
          className={styles.headerButton}
          aria-expanded={isExpanded}
          aria-label={isExpanded ? t('chat.codeBlockCollapse') : t('chat.codeBlockExpand')}
          onClick={() => setIsExpanded((value) => !value)}
        >
          <CaretRightIcon size={14} weight="bold" className={styles.caret} />
          <span className={styles.title}>{language?.trim() || t('chat.codeBlockPlainText')}</span>
          <span className={styles.meta}>{t('chat.codeBlockLines', { count: lineCount })}</span>
        </button>
      </div>
      {isExpanded ? codeContent : null}
    </div>
  )
}
