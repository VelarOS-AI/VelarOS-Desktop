import { forwardRef, type ReactElement } from 'react'

import {
  ReadOnlyDiffCodeMirror,
  type ReadOnlyDiffCodeMirrorHandle,
} from '@/features/workbench/components/editor/ReadOnlyDiffCodeMirror'
import type { WorkbenchUnifiedDiffRow } from '@/features/workbench/models/git/workbenchGitDiffModel'
import type { WorkbenchThemeId } from '@/features/workbench/models/settings/workbenchPreferences'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export type WorkbenchUnifiedDiffRowsHandle = ReadOnlyDiffCodeMirrorHandle

interface WorkbenchUnifiedDiffRowsProps {
  rows: WorkbenchUnifiedDiffRow[]
  path: Nullable<string>
  workbenchTheme: WorkbenchThemeId
  ariaLabel?: string
}

/**
 * Workbench 唯一的文件差异查看器。Git、提交、AI 变更与本地历史都经过这里，
 * 共享双列行号、语法高亮、增删底色和词级差异高亮。
 */
export const WorkbenchUnifiedDiffRows = forwardRef<
  WorkbenchUnifiedDiffRowsHandle,
  WorkbenchUnifiedDiffRowsProps
>(function WorkbenchUnifiedDiffRows({ rows, path, workbenchTheme, ariaLabel }, ref): ReactElement {
  return (
    <div className={styles.workbenchUnifiedDiffViewer} aria-label={ariaLabel}>
      <ReadOnlyDiffCodeMirror ref={ref} rows={rows} path={path} workbenchTheme={workbenchTheme} />
    </div>
  )
})
