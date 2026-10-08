import { type ReactElement, useMemo } from 'react'

import { useI18n } from '@/i18n/core/I18nContext'

import { buildCodeViewerDiffModel } from './codeViewerDiff'

import styles from '@/styles/features/CodeViewer.module.css'

interface CodeViewerDiffPaneProps {
  beforeContent: string
  afterContent: string
}

/** 只读 diff 面：全上下文行渲染,新增 / 删除按行着色。 */
export function CodeViewerDiffPane({
  beforeContent,
  afterContent,
}: CodeViewerDiffPaneProps): ReactElement {
  const { t } = useI18n()
  const model = useMemo(
    () => buildCodeViewerDiffModel(beforeContent, afterContent),
    [afterContent, beforeContent]
  )

  return (
    <div className={styles.diffPane}>
      <div className={styles.diffSummaryBar}>
        <span className={styles.diffAddedCount}>+{model.added}</span>
        <span className={styles.diffRemovedCount}>-{model.removed}</span>
        <span className={styles.diffSummaryHint}>{t('codeViewer.diffReadOnlyHint')}</span>
      </div>
      <div className={styles.diffScroll}>
        <table className={styles.diffTable}>
          <tbody>
            {model.rows.map((row, index) => (
              <tr key={index} className={styles.diffRow} data-kind={row.kind}>
                <td className={styles.diffLineNumber}>{row.oldLine ?? ''}</td>
                <td className={styles.diffLineNumber}>{row.newLine ?? ''}</td>
                <td className={styles.diffMarker}>
                  {row.kind === 'add' ? '+' : row.kind === 'remove' ? '-' : ''}
                </td>
                <td className={styles.diffText}>{row.text || ' '}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
