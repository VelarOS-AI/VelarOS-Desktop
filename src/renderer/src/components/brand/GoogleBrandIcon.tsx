import { type ReactElement, type SVGProps } from 'react'

interface GoogleBrandIconProps extends Omit<SVGProps<SVGSVGElement>, 'height' | 'width'> {
  readonly size?: number
}

function GoogleBrandIcon({ size = 20, ...props }: GoogleBrandIconProps): ReactElement {
  return (
    <svg
      {...props}
      aria-hidden="true"
      focusable="false"
      height={size}
      viewBox="0 0 16 16"
      width={size}
    >
      <path
        fill="#4285f4"
        d="M15.68 8.18c0-.55-.05-1.08-.14-1.59H8v3.01h4.31a3.69 3.69 0 0 1-1.6 2.42v1.98h2.58c1.51-1.39 2.39-3.44 2.39-5.82Z"
      />
      <path
        fill="#34a853"
        d="M8 16c2.16 0 3.97-.72 5.29-1.95l-2.58-1.98c-.72.48-1.63.76-2.71.76-2.08 0-3.84-1.4-4.47-3.29H.86v2.04A7.99 7.99 0 0 0 8 16Z"
      />
      <path
        fill="#fbbc05"
        d="M3.53 9.54A4.8 4.8 0 0 1 3.28 8c0-.54.09-1.06.25-1.54V4.42H.86A7.99 7.99 0 0 0 0 8c0 1.29.31 2.51.86 3.58l2.67-2.04Z"
      />
      <path
        fill="#ea4335"
        d="M8 3.17c1.17 0 2.23.4 3.06 1.2l2.29-2.29C11.97.79 10.16 0 8 0A7.99 7.99 0 0 0 .86 4.42l2.67 2.04C4.16 4.57 5.92 3.17 8 3.17Z"
      />
    </svg>
  )
}

export { GoogleBrandIcon }
