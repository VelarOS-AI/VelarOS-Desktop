import {
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type ReactElement,
  useMemo,
} from 'react'
import {
  PrismAsyncLight as SyntaxHighlighter,
  type SyntaxHighlighterProps,
} from 'react-syntax-highlighter'
import { oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'

import { CopyButton } from '@velaros/ui-velar'

import { getMarkdownBlockPresentation } from '@utils/markdown/markdownBlockPresentation.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/markdown/MarkdownCodeBlock.module.css'

interface MarkdownCodeBlockProps extends ComponentPropsWithoutRef<'code'> {
  inline?: boolean
  block?: boolean
  node?: unknown
  formatPathForDisplay?: (path: string) => string
}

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

const BLOCK_CODE_PRE_STYLE: CSSProperties = {
  margin: 0,
  padding: '10px 18px 10px 0',
  background: 'transparent',
  color: '#111827',
  overflow: 'visible',
}

const BLOCK_CODE_LINE_NUMBER_STYLE: CSSProperties = {
  position: 'sticky',
  left: 0,
  zIndex: 2,
  display: 'inline-block',
  boxSizing: 'content-box',
  minWidth: 0,
  paddingInline: 5,
  marginRight: 8,
  background: 'var(--background-panel)',
  color: 'var(--foreground-tertiary)',
  textAlign: 'right',
  userSelect: 'none',
  fontVariantNumeric: 'tabular-nums',
  borderRight: '1px solid rgba(15, 15, 15, 0.05)',
}

function extractLanguage(className?: string): Nullable<string> {
  if (!className) {
    return null
  }

  const match = className.match(/language-([a-z0-9#+.-]+)/i)
  return toNullable(match?.[1]?.toLowerCase())
}

export function MarkdownCodeBlock({
  inline,
  block = false,
  className,
  children,
  formatPathForDisplay: _formatPathForDisplay,
  node: _node,
  ...props
}: MarkdownCodeBlockProps): ReactElement {
  const { t } = useI18n()
  const code = useMemo(() => String(children ?? '').replace(/\n$/, ''), [children])
  const lineNumberStyle = useMemo<CSSProperties>(() => {
    const lineCount = Math.max(1, code.split('\n').length)
    const digitCount = String(lineCount).length

    return {
      ...BLOCK_CODE_LINE_NUMBER_STYLE,
      width: `${digitCount}ch`,
    }
  }, [code])
  const language = extractLanguage(className)
  const isBlock = block || Object.is(inline, false)

  if (!isBlock) {
    return (
      <code className={styles.inlineCode} {...props}>
        {children}
      </code>
    )
  }

  const presentation = getMarkdownBlockPresentation({ code, language })

  if (presentation === 'path') {
    return <div className={styles.plainTextBlock}>{code}</div>
  }

  const syntaxLanguage = presentation === 'plain' ? 'text' : (language ?? 'text')

  return (
    <div className={styles.highlightBlock}>
      <CopyButton
        value={code}
        label={t('chat.codeBlockCopy')}
        copiedLabel={t('chat.codeBlockCopied')}
        className={styles.contentCopyButton}
      />
      <div className={styles.scroller}>
        <SyntaxHighlighter
          language={syntaxLanguage}
          style={BLOCK_CODE_THEME}
          showLineNumbers
          customStyle={BLOCK_CODE_PRE_STYLE}
          lineNumberStyle={lineNumberStyle}
          codeTagProps={{ ...props, className: styles.codeBody }}
        >
          {code}
        </SyntaxHighlighter>
      </div>
    </div>
  )
}
