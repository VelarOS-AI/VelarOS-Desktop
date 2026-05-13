import type { SyntaxHighlighterProps } from 'react-syntax-highlighter'
import { oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'

/** Prism token colors plus panel-friendly pre/code (SyntaxHighlighter still needs a `style`). */
export const componentLibraryPrismStyle: NonNullable<SyntaxHighlighterProps['style']> = {
  ...oneLight,
  'pre[class*="language-"]': {
    ...oneLight['pre[class*="language-"]'],
    margin: 0,
    padding: 0,
    background: 'transparent',
    color: 'var(--foreground)',
    textShadow: 'none',
    overflow: 'visible',
  },
  'code[class*="language-"]': {
    ...oneLight['code[class*="language-"]'],
    background: 'transparent',
    color: 'var(--foreground)',
    fontFamily: 'inherit',
    textShadow: 'none',
  },
}
