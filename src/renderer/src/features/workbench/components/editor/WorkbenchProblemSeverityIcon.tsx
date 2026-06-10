import { InfoIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { type ReactElement } from 'react'

export type WorkbenchProblemSeverityIconKind = 'error' | 'warning' | 'spelling' | 'hint'

interface WorkbenchProblemSeverityIconProps {
  kind: WorkbenchProblemSeverityIconKind
  size?: number
  className?: string
}

function ProblemErrorIcon({ size, className }: Pick<WorkbenchProblemSeverityIconProps, 'size' | 'className'>): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      className={className}
      aria-hidden
      focusable="false"
    >
      <circle cx="8" cy="8" r="7" fill="var(--status-red)" />
      <rect x="7.25" y="3.75" width="1.5" height="5.75" rx="0.75" fill="white" />
      <circle cx="8" cy="11.75" r="1" fill="white" />
    </svg>
  )
}

function ProblemSpellingIcon({ size, className }: Pick<WorkbenchProblemSeverityIconProps, 'size' | 'className'>): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      className={className}
      aria-hidden
      focusable="false"
    >
      <path
        d="M3.25 8.25 6.5 11.5 12.75 5"
        fill="none"
        stroke="var(--status-green)"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2.25 13.35c1.1-1.1 2.35.95 3.45-.15s2.35.95 3.45-.15 2.35.95 3.45-.15 2.35.95 3.45-.15"
        fill="none"
        stroke="var(--status-green)"
        strokeWidth="1"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function WorkbenchProblemSeverityIcon({
  kind,
  size = 12,
  className,
}: WorkbenchProblemSeverityIconProps): ReactElement {
  switch (kind) {
    case 'error': {
      return <ProblemErrorIcon size={size} className={className} />
    }
    case 'warning': {
      return <WarningCircleIcon size={size} weight="fill" className={className} aria-hidden />
    }
    case 'spelling': {
      return <ProblemSpellingIcon size={size} className={className} />
    }
    default: {
      return <InfoIcon size={size} weight="fill" className={className} aria-hidden />
    }
  }
}
