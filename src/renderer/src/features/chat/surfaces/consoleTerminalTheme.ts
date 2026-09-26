import type { ITheme } from '@xterm/xterm'

/**
 * 把任何 CSS 颜色（含 oklch()、var() 链）折成 xterm 认得的 #rrggbb[aa]：画到 1×1 画布上读像素。
 * xterm 只认 hex / rgb()，界面的调色板大多不是。
 */
function createCssColorResolver(
  targetDocument: Document
): (value: string, fallback: string) => string {
  const canvas = targetDocument.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const sentinel = '#010203'

  return (value, fallback) => {
    const trimmed = value.trim()
    if (!trimmed || !context) return fallback

    context.fillStyle = sentinel
    context.fillStyle = trimmed
    if (context.fillStyle === sentinel && trimmed.toLowerCase() !== sentinel) return fallback
    context.clearRect(0, 0, 1, 1)
    context.fillRect(0, 0, 1, 1)
    const [red = 0, green = 0, blue = 0, alpha = 255] = context.getImageData(0, 0, 1, 1).data
    const channel = (component: number): string => component.toString(16).padStart(2, '0')
    return `#${channel(red)}${channel(green)}${channel(blue)}${alpha < 255 ? channel(alpha) : ''}`
  }
}

/** 按终端所在元素此刻的主题变量算 xterm 配色（命令台是独立子窗，变量从它自己的文档读）；换主题时重算。 */
export function buildConsoleTerminalTheme(element: HTMLElement): ITheme {
  const view = element.ownerDocument.defaultView ?? window
  const styles = view.getComputedStyle(element)
  const resolve = createCssColorResolver(element.ownerDocument)
  const variable = (name: string, fallback: string): string =>
    resolve(styles.getPropertyValue(name), fallback)

  const background = variable('--card', '#ffffff')
  const foreground = variable('--foreground', '#1f2328')
  const muted = variable('--muted-foreground', '#6e7781')
  const red = variable('--status-red', '#dc2626')
  const green = variable('--status-green', '#16a34a')
  const yellow = variable('--status-amber', '#d97706')
  const blue = variable('--status-blue', '#2563eb')
  const magenta = variable('--status-violet', '#7c3aed')
  const cyan = variable('--status-teal', '#0d9488')

  return {
    background,
    foreground,
    cursor: foreground,
    cursorAccent: background,
    selectionBackground: `${blue.slice(0, 7)}40`,
    black: foreground,
    red,
    green,
    yellow,
    blue,
    magenta,
    cyan,
    white: muted,
    brightBlack: muted,
    brightRed: red,
    brightGreen: green,
    brightYellow: yellow,
    brightBlue: blue,
    brightMagenta: magenta,
    brightCyan: cyan,
    brightWhite: foreground,
  }
}

/** 终端用界面的等宽字体。 */
export function readConsoleTerminalFontFamily(element: HTMLElement): string {
  const view = element.ownerDocument.defaultView ?? window
  return (
    view.getComputedStyle(element).getPropertyValue('--font-mono').trim() ||
    'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
  )
}
