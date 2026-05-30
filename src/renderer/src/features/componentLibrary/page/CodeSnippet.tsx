import { memo, type ReactElement } from 'react'
import { PrismAsyncLight as SyntaxHighlighter } from 'react-syntax-highlighter'

import { componentLibraryPrismStyle } from './prismComponentLibraryTheme'

import styles from '@/styles/features/componentLibrary/ComponentLibraryPage.module.css'

interface CodeSnippetProps {
  code: string
  language?: string
  showLineNumbers?: boolean
}

/** 文档用语法高亮块：令牌颜色来自样式对象，外壳来自样式模块。 */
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
