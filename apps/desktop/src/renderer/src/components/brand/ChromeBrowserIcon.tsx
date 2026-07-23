import { type ReactElement, type SVGProps } from 'react'

interface ChromeBrowserIconProps extends Omit<SVGProps<SVGSVGElement>, 'height' | 'width'> {
  readonly size?: number | string
}

/**
 * 单色 Chrome 风格标识。
 *
 * 使用 currentColor 跟随所在控件的前景色。图形由直接描边组成，不依赖 SVG mask、
 * clipPath 或页面内片段引用，因此放进 portal、顶栏和菜单时都能稳定显示。
 */
function ChromeBrowserIcon({
  size = 16,
  ...props
}: ChromeBrowserIconProps): ReactElement {
  return (
    <svg
      {...props}
      aria-hidden="true"
      fill="none"
      focusable="false"
      height={size}
      viewBox="0 0 24 24"
      width={size}
    >
      <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="12" cy="12" r="3.45" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M12 8.55h8.02M8.99 10.28 5.08 4.03M13.9 14.88 9.72 21"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
    </svg>
  )
}

export { ChromeBrowserIcon }
