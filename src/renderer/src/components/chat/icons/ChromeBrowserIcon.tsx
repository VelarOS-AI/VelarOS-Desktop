import { type ReactElement, useId } from 'react'

export function ChromeBrowserIcon({ size = 16 }: { size?: number | string }): ReactElement {
  const clipId = useId().replace(/:/g, '')

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <g clipPath={`url(#${clipId})`}>
        <path
          fill="var(--brand-chrome-red)"
          d="M12 2a10 10 0 0 1 8.66 5H12a5 5 0 0 0-4.33 2.5L4.22 3.53A9.96 9.96 0 0 1 12 2Z"
        />
        <path
          fill="var(--brand-chrome-yellow)"
          d="m4.22 3.53 3.45 5.97A5 5 0 0 0 12 17h.02l-3.46 5A10 10 0 0 1 4.22 3.53Z"
        />
        <path
          fill="var(--brand-chrome-green)"
          d="M16.33 9.5 20.66 7A10 10 0 0 1 8.56 22l3.46-5a5 5 0 0 0 4.31-7.5Z"
        />
      </g>
      <circle cx="12" cy="12" r="4.6" fill="#FFFFFF" />
      <circle cx="12" cy="12" r="3.35" fill="var(--brand-chrome-blue)" />
      <defs>
        <clipPath id={clipId}>
          <circle cx="12" cy="12" r="10" />
        </clipPath>
      </defs>
    </svg>
  )
}
