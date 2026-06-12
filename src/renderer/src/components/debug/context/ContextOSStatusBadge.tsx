import type { ReactElement } from 'react'

import { Text } from '@velaros/ui/primitives/display/Text'

import styles from '@/styles/components/debug/panel/ContextOSPanel.module.css'

export type ContextOSStatusTone = 'ok' | 'warn' | 'neutral'

interface ContextOSStatusBadgeProps {
  label: string
  tone?: ContextOSStatusTone
}

export function ContextOSStatusBadge({
  label,
  tone = 'neutral',
}: ContextOSStatusBadgeProps): ReactElement {
  const toneClassName =
    tone === 'ok'
      ? styles.statusOk
      : tone === 'warn'
        ? styles.statusWarn
        : styles.statusNeutral

  return (
    <Text className={`${styles.statusBadge} ${toneClassName}`} aria-label={label}>
      {label}
    </Text>
  )
}
