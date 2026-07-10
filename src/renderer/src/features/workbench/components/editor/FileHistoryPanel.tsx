import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { ClockCounterClockwiseIcon, MagnifyingGlassIcon, XIcon } from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'

import { useBlockWheelScroll } from '@hooks/ui/useBlockWheelScroll'
import { useDismissOnWindowInteract } from '@hooks/ui/useDismissOnWindowInteract'
import { HistoryTimeline } from '@/features/workbench/components/editor/HistoryTimeline'
import { ReadOnlyWorkbenchCode } from '@/features/workbench/components/editor/ReadOnlyWorkbenchCode'
import { WorkbenchUnifiedDiffRows } from '@/features/workbench/components/git/WorkbenchUnifiedDiffRows'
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

interface FileHistoryPanelProps {
  sessionId: Nullable<string>
  projectRoot: string
  path: string
  workbenchTheme: WorkbenchThemeId
  initialMode: FileHistoryMode
  /** 当前编辑器里的实时内容，用于「差异」视图与所选版本对比。 */
  currentContent: string
  onRestore: (content: string) => void
  onClose: () => void
}

type HistoryPaneView = 'content' | 'diff'

function fileNameFromPath(path: string): string {
  return path.split('/').findLast((value) => !!value) ?? path
}

export function FileHistoryPanel({
  sessionId,
  projectRoot,
  path,
  workbenchTheme,
  initialMode,
  currentContent,
  onRestore,
  onClose,
}: FileHistoryPanelProps): ReactElement {
  const { t, locale } = useI18n()
  const panelRef = useRef<HTMLDivElement>(null)
  const [mode, setMode] = useState<FileHistoryMode>(initialMode)
  const [view, setView] = useState<HistoryPaneView>('content')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)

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

  useDismissOnWindowInteract({
    enabled: true,
    onDismiss: onClose,
    ignoreMouseDown: (event) =>
      event.target instanceof Node && !!panelRef.current?.contains(event.target),
  })
  useBlockWheelScroll(panelRef, true)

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

  // 差异视图：所选版本（旧）与当前编辑器内容（新）的行级 diff。
  const diffRows = useMemo(() => {
    if (view !== 'diff' || isNull(selected.content)) return []
    return buildWorkbenchContentDiffRows(path, selected.content, currentContent)
  }, [view, selected.content, currentContent, path])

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
    <div className={styles.editorGitHistoryOverlay}>
      <div ref={panelRef} className={styles.editorGitHistoryPanel} role="dialog">
        <header className={styles.editorGitHistoryHeader}>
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
        <ScrollArea className={styles.editorHistoryDiffScroll}>
          <div className={styles.gitDiffLines}>
            <WorkbenchUnifiedDiffRows rows={diffRows} />
          </div>
        </ScrollArea>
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
