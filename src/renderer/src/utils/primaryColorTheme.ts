import { isString } from '@velaros-ai/velaros/core'

/** 没有有效持久化偏好时使用的出厂主题色。 */
export const DEFAULT_PRIMARY_COLOR = '#2563eb'

type PrimaryColorThemeVariables = Record<`--${string}`, string>

interface RgbColor {
  r: number
  g: number
  b: number
}

const ShortHexColorPattern = /^#[\da-f]{3}$/iu
const LongHexColorPattern = /^#[\da-f]{6}$/iu
function expandShortHexColor(color: string): string {
  return `#${color
    .slice(1)
    .split('')
    .map((char) => `${char}${char}`)
    .join('')}`
}

export function normalizePrimaryColor(value: unknown): string {
  if (!isString(value)) return DEFAULT_PRIMARY_COLOR

  const color = value.trim()
  if (ShortHexColorPattern.test(color)) return expandShortHexColor(color).toLowerCase()
  if (LongHexColorPattern.test(color)) return color.toLowerCase()

  return DEFAULT_PRIMARY_COLOR
}

function hexToRgb(color: string): RgbColor {
  const normalized = normalizePrimaryColor(color)
  const value = Number.parseInt(normalized.slice(1), 16)

  return {
    r: (value >> 16) & 255,
    g: (value >> 8) & 255,
    b: value & 255,
  }
}

function rgbChannelList(color: string): string {
  const { r, g, b } = hexToRgb(color)
  return `${r}, ${g}, ${b}`
}

function relativeLuminanceChannel(channel: number): number {
  const value = channel / 255

  return value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function relativeLuminance(color: string): number {
  const { r, g, b } = hexToRgb(color)
  return (
    0.2126 * relativeLuminanceChannel(r) +
    0.7152 * relativeLuminanceChannel(g) +
    0.0722 * relativeLuminanceChannel(b)
  )
}

function contrastRatio(firstLuminance: number, secondLuminance: number): number {
  return (
    (Math.max(firstLuminance, secondLuminance) + 0.05) /
    (Math.min(firstLuminance, secondLuminance) + 0.05)
  )
}

function resolvePrimaryForeground(color: string): string {
  const white = '#ffffff'
  const dark = '#111111'
  const luminance = relativeLuminance(color)
  const whiteContrast = contrastRatio(luminance, relativeLuminance(white))
  const darkContrast = contrastRatio(luminance, relativeLuminance(dark))

  return darkContrast > whiteContrast ? dark : white
}

function buildPrimaryColorThemeVariables(primaryColor: unknown): PrimaryColorThemeVariables {
  const color = normalizePrimaryColor(primaryColor)
  const rgb = rgbChannelList(color)
  const foreground = resolvePrimaryForeground(color)

  return {
    '--primary': color,
    '--primary-rgb': rgb,
    '--primary-foreground': foreground,
    '--ring': 'rgba(var(--primary-rgb), 0.3)',
    '--status-blue-rgb': rgb,
    '--status-blue-contrast-rgb': rgb,
    '--status-blue-strong-rgb': rgb,
    '--status-blue-muted-rgb': rgb,
    '--control-checked-rgb': rgb,
    '--control-checked': 'var(--primary)',
    '--control-checked-border': 'color-mix(in srgb, var(--primary) 34%, white)',
    '--control-checked-surface': 'color-mix(in srgb, var(--primary) 10%, white)',
    '--control-switch-checked': 'var(--primary)',
    '--control-switch-checked-hover': 'color-mix(in srgb, var(--primary) 88%, black)',
    '--control-themed-bg': 'color-mix(in srgb, var(--primary) 5%, var(--color-white))',
    '--control-themed-hover-bg': 'color-mix(in srgb, var(--primary) 7%, var(--color-white))',
    '--control-themed-open-bg': 'color-mix(in srgb, var(--primary) 9%, var(--color-white))',
    '--control-themed-disabled-bg': 'color-mix(in srgb, var(--primary) 3%, var(--color-white))',
    '--control-themed-border': 'color-mix(in srgb, var(--primary) 14%, rgba(15, 15, 15, 0.08))',
    '--control-gray-hover-bg': 'color-mix(in srgb, var(--primary) 7%, transparent)',
    '--shell-sidebar-hover-bg': 'color-mix(in srgb, var(--primary) 6%, transparent)',
    '--shell-sidebar-active-bg': 'color-mix(in srgb, var(--primary) 5%, transparent)',
    '--chrome-rail-selected-bg': 'color-mix(in srgb, var(--primary) 10%, transparent)',
    '--chrome-rail-hover-bg': 'color-mix(in srgb, var(--primary) 6%, transparent)',
    '--memory-accent-rgb': rgb,
    '--memory-accent-contrast-rgb': rgb,
    '--ui-metric-chunks': 'var(--memory-accent)',
    '--ui-metric-kind-user': 'var(--memory-accent)',
    '--ui-metric-kind-project': 'var(--memory-accent)',
    '--ui-metric-kind-task': 'var(--memory-accent)',
  }
}

export function applyPrimaryColorTheme(
  target: Pick<CSSStyleDeclaration, 'setProperty' | 'removeProperty'>,
  primaryColor: unknown
): void {
  const variables = buildPrimaryColorThemeVariables(primaryColor)

  for (const [name, value] of Object.entries(variables)) {
    target.setProperty(name, value)
  }
}
