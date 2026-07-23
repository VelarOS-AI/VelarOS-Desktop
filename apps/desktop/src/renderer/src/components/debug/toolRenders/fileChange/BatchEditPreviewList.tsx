import React, { memo, type ReactElement } from 'react'

import { isEmpty } from '@velaros/core'

import {
  FileChangeSummaryList,
  type FileChangeSummaryListEntry,
} from '@components/chat/conversation/files/FileChangeSummaryList'
import type { MessageKey } from '@/i18n'

import type { BatchEditModel } from './batchEditRenderModel'

import styles from '@/styles/components/debug/toolRenders/fileChange/FileChangeToolRender.module.css'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

export interface BatchEditPreviewListProps {
  model: BatchEditModel
  entries: FileChangeSummaryListEntry[]
  expandedKeys: ReadonlySet<string>
  formatPathForDisplay?: (path: string) => string
  onOpenEntry: (entry: FileChangeSummaryListEntry) => void
  onToggleEntry: (key: string) => void
  onToggleEntryChanges: (entry: FileChangeSummaryListEntry) => void
  isRunning: boolean
  t: Translate
}

export const BatchEditPreviewList = memo(
  ({
    model,
    entries,
    expandedKeys,
    formatPathForDisplay,
    onOpenEntry,
    onToggleEntry,
    onToggleEntryChanges,
    isRunning,
    t,
  }: BatchEditPreviewListProps): ReactElement => {
    if (isEmpty(model.files)) return (
        <div className={styles.feedbackCard}>
          {isRunning ? t('chat.fileChangeBatchApplying') : t('chat.fileChangePreviewUnavailable')}
        </div>
      )

    return (
      <FileChangeSummaryList
        entries={entries}
        expandedKeys={expandedKeys}
        formatPathForDisplay={formatPathForDisplay}
        onOpenEntry={onOpenEntry}
        onToggleEntry={onToggleEntry}
        onToggleEntryChanges={onToggleEntryChanges}
      />
    )
  }
)

BatchEditPreviewList.displayName = 'BatchEditPreviewList'
