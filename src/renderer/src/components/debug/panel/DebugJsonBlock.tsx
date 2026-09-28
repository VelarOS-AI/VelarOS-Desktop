import { useMemo } from 'react'
import type { ReactElement } from 'react'

import { formatDebugContent } from '@/utils/debug/formatDebugContent'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

/** 完整展示结构化内容，长文本在限定高度内滚动查看。 */
export function DebugJsonBlock({ value }: { value: unknown }): ReactElement {
  const text = useMemo(() => formatDebugContent(value), [value])
  return <pre className={styles.jsonContent}>{text}</pre>
}
