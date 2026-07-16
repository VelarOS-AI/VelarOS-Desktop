import { type ReactElement, type SVGProps, useId } from 'react'

interface ChromeBrowserIconProps extends Omit<SVGProps<SVGSVGElement>, 'height' | 'width'> {
  readonly size?: number | string
}

/**
 * 单色 Chrome 风格标识。
 *
 * 使用 currentColor 跟随所在控件的前景色；分区和中心环通过透明镂空形成，
 * 因此在亮色、暗色和选中态下都保持清晰，不依赖品牌彩色 token。
 */
function ChromeBrowserIcon({
  size = 16,
  ...props
}: ChromeBrowserIconProps): ReactElement {
  const maskId = `chrome-browser-icon-${useId().replace(/:/g, '')}`

  return (
    <svg
      {...props}
      aria-hidden="true"
      focusable="false"
      height={size}
      viewBox="0 0 24 24"
      width={size}
    >
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <circle cx="12" cy="12" r="10" fill="white" />
          <path
            d="M12 7h8.66M7.67 9.5 4.22 3.53M12.02 17 8.56 22"
            fill="none"
            stroke="black"
            strokeWidth="1.35"
          />
          <circle cx="12" cy="12" r="4.6" fill="black" />
          <circle cx="12" cy="12" r="3.25" fill="white" />
        </mask>
      </defs>
      <circle cx="12" cy="12" r="10" fill="currentColor" mask={`url(#${maskId})`} />
    </svg>
  )
}

export { ChromeBrowserIcon }
