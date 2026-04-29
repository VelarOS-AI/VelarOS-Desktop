import React, { useMemo } from 'react'
import {
  createElement,
  Prism as SyntaxHighlighter,
  type SyntaxHighlighterProps,
} from 'react-syntax-highlighter'
import { oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'
import { CopyButton } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/MarkdownCodeBlock.module.css'

interface MarkdownCodeBlockProps extends React.ComponentPropsWithoutRef<'code'> {
  inline?: boolean
  block?: boolean
  node?: unknown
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
  node: _node,
  ...props
}: MarkdownCodeBlockProps): React.ReactElement {
  const { t } = useI18n()
  const code = useMemo(() => String(children ?? '').replace(/\n$/, ''), [children])
  const language = extractLanguage(className)
  const isBlock = block || inline === false

  if (!isBlock) {
    return (
      <code className={styles.inlineCode} {...props}>
        {children}
      </code>
    )
  }

  const highlightedCode = (
    <div className={styles.scroller}>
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
  )

  return (
    <div className={styles.root}>
      <CopyButton
        value={code}
        label={t('chat.codeBlockCopy')}
        copiedLabel={t('chat.codeBlockCopied')}
        className={styles.copyButton}
      />
      {highlightedCode}
    </div>
  )
}
