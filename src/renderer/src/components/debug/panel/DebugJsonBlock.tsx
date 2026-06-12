import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'

import { formatDebugValue } from '@utils/chat/chatTrace.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

interface DebugJsonBlockProps {
  value: unknown
  previewLines?: number
}

export function DebugJsonBlock({ value, previewLines = 8 }: DebugJsonBlockProps): ReactElement {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const text = useMemo(() => formatDebugValue(value), [value])
  const lines = useMemo(() => text.split('\n'), [text])
  const needsTruncation = lines.length > previewLines
  const displayText =
    expanded || !needsTruncation ? text : `${lines.slice(0, previewLines).join('\n')}\n…`

  return (
    <div className={styles.jsonBlock}>
      <pre className={styles.jsonPreview}>{displayText}</pre>
      {needsTruncation ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={styles.jsonToggle}
          onClick={() => setExpanded((previous) => !previous)}
        >
          {expanded ? t('debug.showPreviewJson') : t('debug.showFullJson')}
        </Button>
      ) : null}
    </div>
  )
}
