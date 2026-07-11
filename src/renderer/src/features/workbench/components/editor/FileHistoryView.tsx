import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import {
  CaretDownIcon,
  CaretUpIcon,
  ClockCounterClockwiseIcon,
  MagnifyingGlassIcon,
  XIcon,
} from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'

import { HistoryTimeline } from '@/features/workbench/components/editor/HistoryTimeline'
import { ReadOnlyWorkbenchCode } from '@/features/workbench/components/editor/ReadOnlyWorkbenchCode'
import {
  WorkbenchUnifiedDiffRows,
  type WorkbenchUnifiedDiffRowsHandle,
} from '@/features/workbench/components/git/WorkbenchUnifiedDiffRows'
import {
  useWorkbenchFileHistory,
  type WorkbenchFileHistoryMode,
} from '@/features/workbench/hooks/useWorkbenchFileHistory'
import { useWorkbenchHistoryRecordContent } from '@/features/workbench/hooks/useWorkbenchHistoryRecordContent'
import { useWorkbenchHistorySearchIndex } from '@/features/workbench/hooks/useWorkbenchHistorySearchIndex'
import { buildWorkbenchContentDiffRows } from '@/features/workbench/models/git/workbenchGitDiffModel'
import type { WorkbenchThemeId } from '@/features/workbench/models/settings/workbenchPreferences'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export type FileHistoryMode = WorkbenchFileHistoryMode

interface FileHistoryViewProps {
  sessionId: Nullable<string>
  projectRoot: string
  path: string
  workbenchTheme: WorkbenchThemeId
  initialMode: FileHistoryMode
  /** 当前文件的实时内容，用于「差异」视图与所选版本对比。 */
  currentContent: string
  onRestore: (content: string) => void
  onClose: () => void
}

type HistoryPaneView = 'content' | 'diff'

function fileNameFromPath(path: string): string {
  return path.split('/').findLast((value) => !!value) ?? path
}

export function FileHistoryView({
  sessionId,
  projectRoot,
  path,
  workbenchTheme,
  initialMode,
  currentContent,
  onRestore,
  onClose,
}: FileHistoryViewProps): ReactElement {
  const { t, locale } = useI18n()
  const [mode, setMode] = useState<FileHistoryMode>(initialMode)
  const [view, setView] = useState<HistoryPaneView>('content')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const diffViewRef = useRef<WorkbenchUnifiedDiffRowsHandle>(null)

  const source = useWorkbenchFileHistory({
    mode,
    sessionId,
    projectRoot,
    path,
    locale,
    enabled: true,
  })
  const selected = useWorkbenchHistoryRecordContent({
    loadContent: source.loadContent,
    selectedId,
  })

  const trimmedQuery = query.trim()
  const searchActive = !trimmedQuery.isEmpty

  const searchIndex = useWorkbenchHistorySearchIndex({
    records: source.records,
    loadContent: source.loadContent,
    active: searchActive,
  })

  // 命中过滤：只保留内容里包含搜索词的版本。
  const filteredRecords = useMemo(() => {
    if (!searchActive) return source.records
    const needle = trimmedQuery.toLowerCase()
    return source.records.filter((record) =>
      (searchIndex.contents.get(record.id) ?? '').toLowerCase().includes(needle)
    )
  }, [searchActive, trimmedQuery, source.records, searchIndex.contents])

  // 记录加载/过滤后，把选中项保持在可见列表内，否则跳到第一条。
  useEffect(() => {
    if (searchActive && searchIndex.isIndexing) return
    if (selectedId && filteredRecords.some((record) => record.id === selectedId)) return
    setSelectedId(toNullable(filteredRecords[0]?.id))
  }, [filteredRecords, searchActive, searchIndex.isIndexing, selectedId])

  // 差异视图：所选版本（旧）与当前文件内容（新）的全文件行级 diff。
  const diffRows = useMemo(() => {
    if (view !== 'diff' || isNull(selected.content)) return []
    return buildWorkbenchContentDiffRows(path, selected.content, currentContent, { fullFile: true })
  }, [view, selected.content, currentContent, path])

  // 变更块数量 = 从「非增删」跨入「增删」的次数（连续增删算一块）。
  const changeCount = useMemo(() => {
    let count = 0
    for (let i = 0; i < diffRows.length; i += 1) {
      const isChange = diffRows[i].kind === 'addition' || diffRows[i].kind === 'deletion'
      const prevChange =
        i > 0 && (diffRows[i - 1].kind === 'addition' || diffRows[i - 1].kind === 'deletion')
      if (isChange && !prevChange) count += 1
    }
    return count
  }, [diffRows])

  const gotoChange = (direction: 1 | -1): void => {
    diffViewRef.current?.goToChange(direction)
  }

  const selectedRecord = source.records.find((record) => record.id === selectedId)

  const canRestore = isNotNull(selected.content) && !selected.isLoading

  const showIndexing = searchActive && searchIndex.isIndexing
  const isLoadingList = source.isLoadingList || showIndexing
  const emptyMessage = searchActive
    ? t('workbench.fileHistorySearchNoMatch')
    : mode === 'local'
      ? t('workbench.localHistoryEmpty')
      : t('workbench.gitLogEmpty')
  const loadingMessage = showIndexing
    ? t('workbench.fileHistorySearching')
    : mode === 'local'
      ? t('workbench.localHistoryLoading')
      : t('workbench.gitLogLoading')

  return (
    <div className={styles.fileHistoryWindowRoot}>
      <header className={`${styles.editorGitHistoryHeader} ${styles.fileHistoryWindowHeader}`}>
        <div className={styles.editorHistoryHeaderMain}>
          <Text truncate className={styles.editorGitHistoryTitle}>
            {t('workbench.fileHistoryTitle', { file: fileNameFromPath(path) })}
          </Text>
          <div className={styles.editorHistoryTabs} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'local'}
              className={styles.editorHistoryTab}
              data-active={mode === 'local'}
              onClick={() => setMode('local')}
            >
              {t('workbench.editorContextLocalHistory')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'git'}
              className={styles.editorHistoryTab}
              data-active={mode === 'git'}
              disabled={!sessionId}
              onClick={() => setMode('git')}
            >
              {t('workbench.editorContextGitHistory')}
            </button>
          </div>
        </div>
        <div className={styles.editorLocalHistoryActions}>
          <div className={styles.editorHistoryTabs} role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'content'}
              className={styles.editorHistoryTab}
              data-active={view === 'content'}
              onClick={() => setView('content')}
            >
              {t('workbench.fileHistoryViewContent')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'diff'}
              className={styles.editorHistoryTab}
              data-active={view === 'diff'}
              onClick={() => setView('diff')}
            >
              {t('workbench.fileHistoryViewDiff')}
            </button>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={!canRestore}
            onClick={() => {
              if (isNotNull(selected.content)) onRestore(selected.content)
            }}
          >
            <ClockCounterClockwiseIcon size={14} />
            <Text truncate>{t('workbench.localHistoryRestore')}</Text>
          </Button>
          <IconButton
            variant="ghost"
            size="icon-sm"
            label={t('workbench.fileHistoryClose')}
            title={t('workbench.fileHistoryClose')}
            onClick={onClose}
          >
            <XIcon size={14} />
          </IconButton>
        </div>
      </header>
      <div className={styles.editorGitHistoryBody}>
        <div className={styles.editorHistoryLeft}>
          <div className={styles.editorHistorySearch}>
            <MagnifyingGlassIcon size={14} className={styles.editorHistorySearchIcon} />
            <Input
              size="sm"
              value={query}
              placeholder={t('workbench.fileHistorySearchPlaceholder')}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <ScrollArea className={styles.editorGitHistoryList}>
            {isLoadingList ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {loadingMessage}
              </Paragraph>
            ) : source.listError ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {source.listError}
              </Paragraph>
            ) : filteredRecords.isEmpty ? (
              <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
                {emptyMessage}
              </Paragraph>
            ) : (
              <HistoryTimeline
                items={filteredRecords}
                selectedId={selectedId}
                onSelect={setSelectedId}
              />
            )}
          </ScrollArea>
        </div>
        <div className={styles.editorHistoryRight}>{renderRight()}</div>
      </div>
    </div>
  )

  function renderRight(): ReactElement {
    if (!selectedId)
      return (
        <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
          {mode === 'local' ? t('workbench.localHistoryEmpty') : t('workbench.gitCommitSelect')}
        </Paragraph>
      )
    if (selected.isLoading)
      return (
        <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
          {mode === 'local' ? t('workbench.localHistoryLoading') : t('workbench.gitDiffLoading')}
        </Paragraph>
      )
    if (selected.error)
      return (
        <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
          {selected.error}
        </Paragraph>
      )

    if (view === 'diff') {
      if (diffRows.isEmpty)
        return (
          <Paragraph spacing="none" tone="muted" className={styles.gitDiffEmpty}>
            {t('workbench.fileHistoryNoDiff')}
          </Paragraph>
        )
      return (
        <div className={styles.editorHistoryDiffPane}>
          <div className={styles.editorHistoryDiffToolbar}>
            <Text truncate className={styles.editorHistoryDiffLabel}>
              {selectedRecord?.title ?? ''}
            </Text>
            <span className={styles.editorHistoryDiffArrow} aria-hidden>
              →
            </span>
            <Text truncate className={styles.editorHistoryDiffLabel}>
              {t('workbench.fileHistoryDiffCurrent')}
            </Text>
            <span className={styles.editorHistoryDiffSpacer} />
            <span className={styles.editorHistoryDiffCount}>
              {t('workbench.fileHistoryDiffCount', { count: changeCount })}
            </span>
            <IconButton
              variant="ghost"
              size="icon-sm"
              disabled={!changeCount}
              label={t('workbench.fileHistoryDiffPrev')}
              title={t('workbench.fileHistoryDiffPrev')}
              onClick={() => gotoChange(-1)}
            >
              <CaretUpIcon size={14} />
            </IconButton>
            <IconButton
              variant="ghost"
              size="icon-sm"
              disabled={!changeCount}
              label={t('workbench.fileHistoryDiffNext')}
              title={t('workbench.fileHistoryDiffNext')}
              onClick={() => gotoChange(1)}
            >
              <CaretDownIcon size={14} />
            </IconButton>
          </div>
          <WorkbenchUnifiedDiffRows
            ref={diffViewRef}
            rows={diffRows}
            path={path}
            workbenchTheme={workbenchTheme}
          />
        </div>
      )
    }

    return (
      <ReadOnlyWorkbenchCode
        content={selected.content ?? ''}
        path={path}
        workbenchTheme={workbenchTheme}
        highlightQuery={searchActive ? trimmedQuery : ''}
      />
    )
  }
}
