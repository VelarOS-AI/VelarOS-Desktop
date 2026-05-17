import { memo, type ReactElement } from 'react'
import { PrismAsyncLight as SyntaxHighlighter } from 'react-syntax-highlighter'

import { componentLibraryPrismStyle } from './prismComponentLibraryTheme'

import styles from '@/styles/features/componentLibrary/ComponentLibraryPage.module.css'

interface CodeSnippetProps {
  code: string
  language?: string
  showLineNumbers?: boolean
}

/** Syntax highlighting block for docs; Prism token colors → style object; chrome → CSS module. */
export const CodeSnippet = memo(function CodeSnippet({
  code,
  language = 'tsx',
  showLineNumbers = false,
}: CodeSnippetProps): ReactElement {
  return (
    <div className={styles.codeBlock}>
      <SyntaxHighlighter
        language={language}
        style={componentLibraryPrismStyle}
        showLineNumbers={showLineNumbers}
        showInlineLineNumbers={!showLineNumbers}
        codeTagProps={{ className: styles.codeBody }}
      >
        {code.trim()}
      </SyntaxHighlighter>
    </div>
  )
})

CodeSnippet.displayName = 'CodeSnippet'
