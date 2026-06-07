import type { ReactElement } from 'react'
import { useState } from 'react'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

export type DebugConsoleRowTone = 'neutral' | 'ok' | 'error' | 'warn'

interface DebugConsoleRowProps {
  primary: string
  meta?: string
  detail?: string
  tone?: DebugConsoleRowTone
  repeatCount?: number
}

export function DebugConsoleRow({
  primary,
  meta,
  detail,
  tone = 'neutral',
  repeatCount = 1,
}: DebugConsoleRowProps): ReactElement {
  const [expanded, setExpanded] = useState(false)
  const hasDetail = !!detail
  const toneClassName =
    tone === 'ok'
      ? styles.rowToneOk
      : tone === 'error'
        ? styles.rowToneError
        : tone === 'warn'
          ? styles.rowToneWarn
          : styles.rowToneNeutral

  return (
    <div className={`${styles.consoleRow} ${toneClassName}`}>
      <button
        type="button"
        className={styles.consoleRowButton}
        disabled={!hasDetail}
        aria-expanded={expanded}
        onClick={() => {
          if (!hasDetail) return
          setExpanded((previous) => !previous)
        }}
      >
        <span className={styles.consoleRowPrimary}>{primary}</span>
        {repeatCount > 1 ? (
          <span className={styles.consoleRowRepeat}>×{repeatCount}</span>
        ) : null}
        {meta ? <span className={styles.consoleRowMeta}>{meta}</span> : null}
      </button>
      {hasDetail && expanded ? <pre className={styles.consoleRowDetail}>{detail}</pre> : null}
    </div>
  )
}
