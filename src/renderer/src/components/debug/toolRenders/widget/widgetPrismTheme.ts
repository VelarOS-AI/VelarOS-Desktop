import type { SyntaxHighlighterProps } from 'react-syntax-highlighter'
import { oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism'

export const widgetCodePrismTheme: NonNullable<SyntaxHighlighterProps['style']> = {
  ...oneLight,
  'pre[class*="language-"]': {
    ...oneLight['pre[class*="language-"]'],
    margin: 0,
    padding: 0,
    background: 'transparent',
    color: 'var(--foreground)',
    textShadow: 'none',
  },
  'code[class*="language-"]': {
    ...oneLight['code[class*="language-"]'],
    background: 'transparent',
    color: 'var(--foreground)',
    textShadow: 'none',
    fontFamily: 'inherit',
  },
}
