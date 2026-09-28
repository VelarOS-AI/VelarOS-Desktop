import type { ReactElement } from 'react'

import { DebugJsonBlock } from './DebugJsonBlock'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

interface DebugConsoleRowProps {
  primary: string
  meta: string
  tone: 'neutral' | 'error' | 'warn'
}

export function DebugConsoleRow({ primary, meta, tone }: DebugConsoleRowProps): ReactElement {
  return (
    <div className={styles.consoleRow} data-tone={tone}>
      <div className={styles.consoleRowMeta}>{meta}</div>
      <DebugJsonBlock value={primary} />
    </div>
  )
}
