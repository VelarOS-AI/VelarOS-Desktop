import type { ITheme } from '@xterm/xterm'

import {
  terminalColorReader,
  terminalFontFamily,
  terminalPalette,
} from '@velaros-ai/ui/conversation/stream'

export function buildConsoleTerminalTheme(element: HTMLElement): ITheme {
  const variable = terminalColorReader(element)
  const background = variable('--card', '#ffffff')
  const foreground = variable('--foreground', '#1f2328')
  const muted = variable('--muted-foreground', '#6e7781')
  const red = variable('--status-red', '#dc2626')
  const green = variable('--status-green', '#16a34a')
  const yellow = variable('--status-amber', '#d97706')
  const blue = variable('--status-blue', '#2563eb')
  const magenta = variable('--status-violet', '#7c3aed')
  const cyan = variable('--status-teal', '#0d9488')

  return terminalPalette(
    {
      background,
      foreground,
      red,
      green,
      yellow,
      blue,
      magenta,
      cyan,
      black: foreground,
      white: muted,
      brightBlack: muted,
    },
    0.25
  )
}

export function readConsoleTerminalFontFamily(element: HTMLElement): string {
  return terminalFontFamily(element, 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace')
}
