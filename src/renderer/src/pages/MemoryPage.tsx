import { type ReactElement, useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowClockwiseIcon,
  BrainIcon,
  CheckCircleIcon,
  MagnifyingGlassIcon,
  SparkleIcon,
  SpinnerGapIcon,
  XIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'
import { useSearchParams } from 'react-router-dom'

import { Badge, Button, IconButton, Input, Text, Title } from '@velaros/ui-foundation'

import { MemoryIndexStatuses, MemoryKinds } from '@shared/constants/storage'
import type { MemoryRecord } from '@shared/types'
import { MemoryRecordList } from '@components/business/memory'
import { MemoryBatchActionDock } from '@components/settings/memory/MemoryBatchActionDock'
import { MemoryDeleteDialog } from '@components/settings/memory/MemoryDeleteDialog'
import { MemoryEditDialog } from '@components/settings/memory/MemoryEditDialog'
import { MemoryInspectDialog } from '@components/settings/memory/MemoryInspectDialog'
import { useChat } from '@hooks/chat'
import { useMemorySettings } from '@hooks/settings/memory/useMemorySettings'
import { useChatPageSurface } from '@/features/chat/hooks/useChatPageSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import { useI18n } from '@/i18n'
import {
  getMemoryTaskOrBranchKey,
  getMemoryWorkspaceRoot,
  normalizeWorkspaceRootPath,
  readMemoryMetaString,
  shortWorkspaceFolderLabel,
} from '@/utils/memory/memoryWorkspaceBinding'

import styles from '@/styles/features/memory/MemoryPage.module.css'

const cx = StyleUtils.bindCx(styles)

interface MemoryKindMetric {
  kind: MemoryRecord['kind']
  label: string
  count: number
  percent: number
}

interface ProjectScopeMetric {
  id: string
  label: string
  count: number
}

interface MemoryPageStats {
  activeCount: number
  archivedCount: number
  candidateCount: number
  issueCount: number
  readyCount: number
  healthPercent: number
  chunkCount: number
  kindMetrics: MemoryKindMetric[]
  projectScopes: ProjectScopeMetric[]
  taskScopeCount: number
}

function isReviewCandidate(memory: MemoryRecord): boolean {
  return (
    memory.source === 'agent:coding-memory-candidate' &&
    memory.metadata.reviewState === 'needs_review'
  )
}

function isProjectScopedMemory(memory: MemoryRecord): boolean {
  return (
    memory.kind === MemoryKinds.PROJECT ||
    memory.kind === MemoryKinds.TASK ||
    !!getMemoryWorkspaceRoot(memory)
  )
}

function buildMemoryPageStats(
  memories: MemoryRecord[],
  locale: string,
  t: ReturnType<typeof useI18n>['t']
): MemoryPageStats {
  const active = memories.filter((memory) => !memory.archived)
  const archivedCount = memories.length - active.length
  const candidateCount = active.filter(isReviewCandidate).length
  const issueCount = active.filter(
    (memory) => memory.indexStatus !== MemoryIndexStatuses.READY || !!memory.indexError
  ).length
  const readyCount = active.filter(
    (memory) => memory.indexStatus === MemoryIndexStatuses.READY
  ).length
  const healthPercent = !active.isEmpty ? Math.round((readyCount / active.length) * 100) : 100
  const chunkCount = active.reduce((total, memory) => total + Math.max(0, memory.chunkCount), 0)
  const countsByKind: Record<MemoryRecord['kind'], number> = {
    [MemoryKinds.SESSION]: 0,
    [MemoryKinds.USER]: 0,
    [MemoryKinds.PROJECT]: 0,
    [MemoryKinds.TASK]: 0,
  }
  const projectScopeCounts = new Map<string, number>()
  const taskScopes = new Set<string>()

  for (const memory of active) {
    countsByKind[memory.kind] += 1

    const workspaceRoot = getMemoryWorkspaceRoot(memory)
    if (workspaceRoot) {
      projectScopeCounts.set(workspaceRoot, (projectScopeCounts.get(workspaceRoot) ?? 0) + 1)
    }

    const taskKey = getMemoryTaskOrBranchKey(memory)
    if (taskKey) {
      taskScopes.add(taskKey)
    }
  }

  const kindLabels: Record<MemoryRecord['kind'], string> = {
    [MemoryKinds.SESSION]: t('memory.kindSession'),
    [MemoryKinds.USER]: t('memory.kindUser'),
    [MemoryKinds.PROJECT]: t('memory.kindProject'),
    [MemoryKinds.TASK]: t('memory.kindTask'),
  }
  const kindMetrics = Object.values(MemoryKinds).map((kind) => ({
    kind,
    label: kindLabels[kind],
    count: countsByKind[kind],
    percent: !active.isEmpty ? Math.round((countsByKind[kind] / active.length) * 100) : 0,
  }))
  const collator = new Intl.Collator(locale, { sensitivity: 'base' })
  const projectScopes = Array.from(projectScopeCounts.entries())
    .map(([scope, count]) => ({
      id: scope,
      label: shortWorkspaceFolderLabel(scope),
      count,
    }))
    .sort((left, right) => right.count - left.count || collator.compare(left.label, right.label))
    .slice(0, 5)

  return {
    activeCount: active.length,
    archivedCount,
    candidateCount,
    issueCount,
    readyCount,
    healthPercent,
    chunkCount,
    kindMetrics,
    projectScopes,
    taskScopeCount: taskScopes.size,
  }
}

function MemoryOverviewBars({ stats }: { stats: MemoryPageStats }): ReactElement {
  const { t } = useI18n()
  const listedTotal = stats.activeCount + stats.archivedCount
  const activeListedPercent = listedTotal
    ? Math.round((stats.activeCount / listedTotal) * 100)
    : 100
  const candidatePressurePercent = stats.activeCount
    ? Math.min(100, Math.round((stats.candidateCount / stats.activeCount) * 100))
    : 0
  const chunkVisualPercent = Math.min(
    100,
    Math.round((stats.chunkCount / Math.max(stats.chunkCount, stats.activeCount * 12 + 48)) * 100)
  )

  const overviewRows = [
    {
      key: 'active',
      label: t('memoryPage.activeMemories'),
      title: t('memoryPage.archivedDetail', { count: stats.archivedCount }),
      value: String(stats.activeCount),
      width: activeListedPercent,
      fillClass: styles.overviewBarActive,
    },
    {
      key: 'health',
      label: t('memoryPage.indexHealth'),
      title: t('memoryPage.readyDetail', { count: stats.readyCount }),
      value: `${stats.healthPercent}%`,
      width: stats.healthPercent,
      fillClass: stats.issueCount > 0 ? styles.overviewBarHealthWarn : styles.overviewBarHealthOk,
    },
    {
      key: 'candidates',
      label: t('memoryPage.reviewQueue'),
      title: t('memoryPage.candidateDetail'),
      value: String(stats.candidateCount),
      width: stats.candidateCount > 0 ? Math.max(candidatePressurePercent, 6) : 0,
      fillClass:
        stats.candidateCount > 0 ? styles.overviewBarCandidatesHot : styles.overviewBarMuted,
    },
    {
      key: 'chunks',
      label: t('memoryPage.vectorChunks'),
      title: t('memoryPage.projectScopeDetail', { count: stats.projectScopes.length }),
      value: String(stats.chunkCount),
      width: stats.chunkCount > 0 ? Math.max(chunkVisualPercent, 6) : 0,
      fillClass: styles.overviewBarChunks,
    },
  ]

  return (
    <section className={styles.panel} aria-label={t('memoryPage.metricsAriaLabel')}>
      <div className={styles.kindBars}>
        {overviewRows.map((row) => (
          <div key={row.key} className={styles.kindBarRow}>
            <div className={styles.kindBarLabel}>
              <span title={row.title}>{row.label}</span>
              <span>{row.value}</span>
            </div>
            <div className={styles.kindBarTrack}>
              <div
                className={StyleUtils.cn(cx("kindBarFill"), row.fillClass)}
                style={{ width: `${row.width}%` }}
              />
            </div>
          </div>
        ))}
      </div>
      <div className={cx("panelHeader", "panelHeaderBelowChart")}>
        <div>
          <Title level={4} className={styles.panelTitle}>
            {t('memoryPage.metricsAriaLabel')}
          </Title>
          <p className={styles.panelMeta}>
            {t('memoryPage.activeShort', { count: stats.activeCount })}
          </p>
        </div>
      </div>
    </section>
  )
}

function MemoryKindBars({ stats }: { stats: MemoryPageStats }): ReactElement {
  const { t } = useI18n()

  return (
    <section className={styles.panel}>
      <div className={styles.kindBars}>
        {stats.kindMetrics.map((metric) => (
          <div key={metric.kind} className={styles.kindBarRow}>
            <div className={styles.kindBarLabel}>
              <span>{metric.label}</span>
              <span>{metric.count}</span>
            </div>
            <div className={styles.kindBarTrack}>
              <div
                className={cx("kindBarFill", `kind-${metric.kind}`)}
                style={{ width: `${metric.percent}%` }}
              />
            </div>
          </div>
        ))}
      </div>
      <div className={cx("panelHeader", "panelHeaderBelowChart")}>
        <div>
          <Title level={4} className={styles.panelTitle}>
            {t('memoryPage.kindStructure')}
          </Title>
          <p className={styles.panelMeta}>
            {t('memoryPage.activeShort', { count: stats.activeCount })}
          </p>
        </div>
      </div>
    </section>
  )
}

function MemoryScopePanel({
  stats,
  selectedWorkspaceRoot,
  onSelectScope,
}: {
  stats: MemoryPageStats
  selectedWorkspaceRoot: Nullable<string>
  onSelectScope: (workspaceRoot: Nullable<string>) => void
}): ReactElement {
  const { t } = useI18n()
  const selectedScope = normalizeWorkspaceRootPath(selectedWorkspaceRoot)

  return (
    <section className={styles.panel}>
      <div className={styles.panelHeader}>
        <div>
          <Title level={4} className={styles.panelTitle}>
            {t('memoryPage.projectScopes')}
          </Title>
          <p className={styles.panelMeta}>
            {t('memoryPage.taskScopeCount', { count: stats.taskScopeCount })}
          </p>
          <p className={styles.panelHint}>{t('memoryPage.workspaceScopesHintShort')}</p>
        </div>
        {selectedWorkspaceRoot ? (
          <Button size="sm" variant="ghost" onClick={() => onSelectScope(null)}>
            {t('memoryPage.allProjects')}
          </Button>
        ) : null}
      </div>
      <div className={styles.scopeList}>
        {!stats.projectScopes.isEmpty ? (
          stats.projectScopes.map((scope) => (
            <button
              key={scope.id}
              type="button"
              className={styles.scopeRow}
              title={scope.id}
              data-active={
                selectedScope === normalizeWorkspaceRootPath(scope.id) ? 'true' : 'false'
              }
              onClick={() => onSelectScope(scope.id)}
            >
              <span className={styles.scopeName}>{scope.label}</span>
              <Badge variant="outline">{scope.count}</Badge>
            </button>
          ))
        ) : (
          <p className={styles.emptyPanelText}>{t('memoryPage.noProjectScopes')}</p>
        )}
      </div>
    </section>
  )
}

function CandidateQueue({
  candidates,
  selectedId,
  submitting,
  onSelect,
  onApprove,
}: {
  candidates: MemoryRecord[]
  selectedId: Nullable<string>
  submitting: boolean
  onSelect: (id: string) => void
  onApprove: (memory: MemoryRecord) => Promise<void>
}): ReactElement {
  const { t } = useI18n()

  return (
    <section className={styles.panel}>
      <div className={styles.panelHeader}>
        <div>
          <Title level={4} className={styles.panelTitle}>
            {t('memoryPage.reviewQueue')}
          </Title>
          <p className={styles.panelMeta}>
            {t('memoryPage.candidateCount', { count: candidates.length })}
          </p>
        </div>
      </div>
      <div className={styles.candidateList}>
        {candidates.length ? (
          candidates.slice(0, 6).map((memory) => (
            <div
              key={memory.id}
              className={cx("candidateRow", selectedId === memory.id && "candidateRowSelected")}
            >
              <button
                type="button"
                className={styles.candidateMain}
                onClick={() => onSelect(memory.id)}
              >
                <span className={styles.candidateTitle}>{memory.title}</span>
                <span className={styles.candidateSummary}>{memory.summary || memory.content}</span>
              </button>
              <IconButton
                label={t('memory.approveCandidate')}
                size="icon-sm"
                variant="ghost"
                disabled={submitting}
                onClick={() => {
                  void onApprove(memory)
                }}
              >
                <CheckCircleIcon size={17} />
              </IconButton>
            </div>
          ))
        ) : (
          <p className={styles.emptyPanelText}>{t('memoryPage.noCandidates')}</p>
        )}
      </div>
    </section>
  )
}

function MemoryAssistantSessionPanel(): ReactElement {
  const { t } = useI18n()
  const { composer, conversation, execution, session } = useChatPageSurface({
    developerContext: 'memory-manager',
    composerPlaceholder: t('memoryPage.assistantPlaceholder'),
  })
  const quickPromptDisabled =
    !!composer.control.input.input.disabled || !!composer.control.input.streaming?.isStreaming

  const submitQuickPrompt = (prompt: string): void => {
    composer.control.input.input.onValueChange(prompt)
    void composer.control.input.input.onSend({ value: prompt, files: [] })
  }

  return (
    <div className={styles.assistantBody}>
      <div className={styles.quickPrompts}>
        <Button
          size="sm"
          variant="outline"
          disabled={quickPromptDisabled}
          onClick={() => submitQuickPrompt(t('memoryPage.quickAuditPrompt'))}
        >
          {t('memoryPage.quickAudit')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={quickPromptDisabled}
          onClick={() => submitQuickPrompt(t('memoryPage.quickDeduplicatePrompt'))}
        >
          {t('memoryPage.quickDeduplicate')}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={quickPromptDisabled}
          onClick={() => submitQuickPrompt(t('memoryPage.quickProjectIndexPrompt'))}
        >
          {t('memoryPage.quickProjectIndex')}
        </Button>
      </div>
      <div className={styles.assistantChatFrame}>
        <ChatSessionPaneSurface
          composerControl={composer.control}
          composerDensity="compact"
          conversation={conversation.conversationState}
          isLanding={conversation.isLanding}
          landingSideLayout="center"
          scrollRef={conversation.scrollRef}
          sessionId={session.id}
          showLandingWorkspaceControl={false}
          workspaceVersion={session.workspaceVersion}
          variant="side"
          onResolveConfirmation={(approved, rejectionMessage) => {
            void execution.resolveConfirmation(approved, rejectionMessage)
          }}
          onSubmitInput={composer.submitAwaitingInput}
          onRewindToMessage={async (messageId) => {
            const rewoundMessage = await execution.rewindToMessage(messageId)
            await composer.restoreMessageToInput(rewoundMessage)
          }}
          onDismissStickyDockItem={execution.dismissStickyDockItem}
        />
      </div>
    </div>
  )
}

function MemoryAssistantDrawer({ onClose }: { onClose: () => void }): ReactElement {
  const { t } = useI18n()
  const { currentSession, ensureSessionKind } = useChat()

  useEffect(() => {
    if (currentSession.kind !== 'chat') {
      ensureSessionKind('chat')
    }
  }, [currentSession.kind, ensureSessionKind])

  return (
    <aside
      className={styles.assistantDrawer}
      role="dialog"
      aria-label={t('memoryPage.assistantTitle')}
    >
      <div className={styles.assistantHeader}>
        <div className={styles.assistantTitleGroup}>
          <SparkleIcon size={16} />
          <Title level={4} className={styles.assistantTitle}>
            {t('memoryPage.assistantTitle')}
          </Title>
        </div>
        <IconButton
          label={t('memoryPage.closeAssistant')}
          size="icon-sm"
          variant="ghost"
          onClick={onClose}
        >
          <XIcon size={17} />
        </IconButton>
      </div>
      {currentSession.kind === 'chat' ? (
        <MemoryAssistantSessionPanel />
      ) : (
        <div className={styles.assistantLoading}>
          <SpinnerGapIcon size={16} className={styles.spinIcon} />
          <Text tone="caption">{t('chat.running')}</Text>
        </div>
      )}
    </aside>
  )
}

function MemoryPage(): ReactElement {
  const { locale, t } = useI18n()
  const [searchParams, setSearchParams] = useSearchParams()
  const [assistantOpen, setAssistantOpen] = useState(false)
  const selectedWorkspaceRoot = readMemoryMetaString(searchParams.get('workspaceRoot'))
  const selectedProjectName = readMemoryMetaString(searchParams.get('projectName'))
  const normalizedSelectedWorkspaceRoot = normalizeWorkspaceRootPath(selectedWorkspaceRoot)
  const selectedProjectLabel = selectedWorkspaceRoot
    ? (selectedProjectName ?? shortWorkspaceFolderLabel(selectedWorkspaceRoot))
    : null
  const setWorkspaceScope = useCallback(
    (workspaceRoot: Nullable<string>): void => {
      const nextSearchParams = new URLSearchParams(searchParams)
      nextSearchParams.delete('mode')

      if (workspaceRoot) {
        nextSearchParams.set('workspaceRoot', workspaceRoot)
        nextSearchParams.set('projectName', shortWorkspaceFolderLabel(workspaceRoot))
      } else {
        nextSearchParams.delete('workspaceRoot')
        nextSearchParams.delete('projectName')
      }

      nextSearchParams.delete('returnProjectId')

      setSearchParams(nextSearchParams)
    },
    [searchParams, setSearchParams]
  )
  const memoryWorkspaceFilter = useCallback(
    (memory: MemoryRecord): boolean => {
      if (!normalizedSelectedWorkspaceRoot) {
        return true
      }

      return (
        normalizeWorkspaceRootPath(getMemoryWorkspaceRoot(memory)) ===
        normalizedSelectedWorkspaceRoot
      )
    },
    [normalizedSelectedWorkspaceRoot]
  )
  const vm = useMemorySettings({
    inspectOnSelect: true,
    memoryFilter: memoryWorkspaceFilter,
    filterResetKey: normalizedSelectedWorkspaceRoot ?? '__all__',
    emptyLabel: normalizedSelectedWorkspaceRoot
      ? t('memoryPage.emptyWorkspaceMemories')
      : t('memory.empty'),
  })
  const { memories, allMemories, selectedId } = vm.records
  const stats = useMemo(() => buildMemoryPageStats(memories, locale, t), [locale, memories, t])
  const projectStats = useMemo(
    () => buildMemoryPageStats(allMemories.filter(isProjectScopedMemory), locale, t),
    [allMemories, locale, t]
  )
  const candidates = useMemo(
    () => memories.filter((memory) => !memory.archived && isReviewCandidate(memory)),
    [memories]
  )
  const busy = vm.overview.loading || vm.overview.submitting

  return (
    <main className={styles.root}>
      <div className={styles.pageShell}>
        <header className={styles.header}>
          <div className={styles.titleBlock}>
            <div className={styles.titleLine}>
              <BrainIcon size={22} />
              <Title level={2} className={styles.pageTitle}>
                {t('memoryPage.title')}
              </Title>
            </div>
            <p className={styles.subtitle}>{t('memoryPage.subtitle')}</p>
          </div>
          <div className={styles.headerActions}>
            {selectedProjectLabel ? (
              <span className={styles.scopeChip} title={selectedWorkspaceRoot as string}>
                <span>{t('memoryPage.selectedProject', { project: selectedProjectLabel })}</span>
                <button
                  type="button"
                  className={styles.scopeChipButton}
                  onClick={() => setWorkspaceScope(null)}
                  aria-label={t('memoryPage.clearWorkspaceScope')}
                >
                  <XIcon size={13} />
                </button>
              </span>
            ) : null}
            <Button
              size="sm"
              variant={assistantOpen ? 'default' : 'outline'}
              onClick={() => setAssistantOpen((open) => !open)}
            >
              <SparkleIcon size={15} />
              {t('memoryPage.askAi')}
            </Button>
            <IconButton
              label={t('common.refresh')}
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              onClick={() => {
                void vm.refresh()
              }}
            >
              <ArrowClockwiseIcon size={18} />
            </IconButton>
          </div>
        </header>

        <div className={styles.contentGrid}>
          <section className={styles.recordsPanel}>
            <div className={styles.recordsHeader}>
              <div>
                <Title level={3} className={styles.sectionTitle}>
                  {t('memory.listTitle')}
                </Title>
              </div>
              <div className={styles.recordsToolbar}>
                <div className={styles.searchBox}>
                  <MagnifyingGlassIcon size={15} />
                  <Input
                    size="sm"
                    value={vm.search.query}
                    placeholder={t('memory.searchPlaceholder')}
                    disabled={busy}
                    onChange={(event) => vm.search.setQuery(event.target.value)}
                    aria-label={t('memory.searchPlaceholder')}
                  />
                </div>
              </div>
            </div>
            <div className={styles.recordsBody}>
              <MemoryRecordList
                {...vm.list.records}
                scrollableBody
                borderless
                rootStyle={{ flex: '1 1 0%', minHeight: 0 }}
                bodyMaxHeight="100%"
                tableFooterSlot={
                  vm.selection.count > 0 ? (
                    <MemoryBatchActionDock
                      visible
                      count={vm.selection.count}
                      submitting={vm.overview.submitting}
                      canArchive={vm.selection.canArchive}
                      onArchive={() => {
                        void vm.actions.runBatchArchive()
                      }}
                      onDelete={vm.actions.openBatchDeleteDialog}
                      onClear={vm.actions.clearRowSelection}
                    />
                  ) : undefined
                }
              />
            </div>
          </section>

          <aside className={styles.sideColumn}>
            <MemoryOverviewBars stats={stats} />
            <MemoryKindBars stats={stats} />
            {!projectStats.projectScopes.isEmpty ? (
              <MemoryScopePanel
                stats={projectStats}
                selectedWorkspaceRoot={selectedWorkspaceRoot}
                onSelectScope={(workspaceRoot) => setWorkspaceScope(workspaceRoot)}
              />
            ) : null}
            {candidates.length > 0 ? (
              <CandidateQueue
                candidates={candidates}
                selectedId={selectedId}
                submitting={vm.overview.submitting}
                onSelect={vm.list.records.onSelect}
                onApprove={vm.actions.approveCandidate}
              />
            ) : null}
          </aside>
        </div>
      </div>

      {assistantOpen && <MemoryAssistantDrawer onClose={() => setAssistantOpen(false)} />}

      <MemoryInspectDialog
        open={vm.inspectOpen}
        detail={vm.detail}
        onOpenChange={vm.actions.setInspectOpen}
      />
      <MemoryEditDialog
        open={vm.dialog.editOpen}
        submitting={vm.overview.submitting}
        draft={vm.dialog.draft}
        draftKindOptions={vm.dialog.draftKindOptions}
        title={vm.dialog.title}
        description={vm.dialog.description}
        action={vm.dialog.action}
        onOpenChange={vm.actions.setEditOpen}
        onDraftChange={vm.actions.updateDraft}
        onSave={() => {
          void vm.actions.saveDraft()
        }}
      />
      <MemoryDeleteDialog
        mode="single"
        open={!!vm.dialog.deleteTarget}
        memoryTitle={vm.dialog.deleteTarget?.title ?? ''}
        submitting={vm.overview.submitting}
        onOpenChange={(open) => {
          if (!open) {
            vm.actions.setDeleteTarget(null)
          }
        }}
        onConfirm={() => {
          void vm.actions.deleteMemory()
        }}
      />
      <MemoryDeleteDialog
        mode="batch"
        open={vm.dialog.batchDeleteOpen}
        count={vm.selection.count}
        submitting={vm.overview.submitting}
        onOpenChange={vm.actions.setBatchDeleteOpen}
        onConfirm={() => {
          void vm.actions.confirmBatchDelete()
        }}
      />
    </main>
  )
}

export default MemoryPage
