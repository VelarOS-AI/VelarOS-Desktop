/**
 * 工作台「项目 AI 索引详情」对话框：展示索引状态、阶段、进度与 code index 诊断信息。
 * 从 WorkbenchPage 抽出，复用同一份 WorkbenchPage.module.css，无视觉/行为变化。
 */
import { type ReactElement } from 'react'

import { isEmpty } from '@velaros/core'
import type { WorkbenchProjectAiIndexStatus } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros/ui/primitives/overlays/Dialog'
import { useWorkbenchI18n } from '@velaros/workbench/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export function ProjectAiIndexDetailsDialog({
  open,
  status,
  skipped,
  isStarting,
  onOpenChange,
  onStartProjectAiIndex,
}: {
  open: boolean
  projectName: string
  projectRoot: string
  status: Nullable<WorkbenchProjectAiIndexStatus>
  skipped: boolean
  isStarting: boolean
  onOpenChange: (open: boolean) => void
  onStartProjectAiIndex: () => void
}): ReactElement {
  const { locale, t } = useWorkbenchI18n()
  const running = isStarting || status?.status === 'indexing'
  const actionDisabled = running
  const rows = [
    {
      label: t('workbench.aiIndexDetailsStatus'),
      value: getProjectAiIndexDetailsStatusLabel(status, skipped, t),
    },
    {
      label: t('workbench.aiIndexDetailsPhase'),
      value: status ? getProjectAiIndexDetailsPhaseLabel(status.phase, t) : null,
    },
    {
      label: t('workbench.aiIndexDetailsProgress'),
      value: status
        ? t('workbench.aiIndexDetailsProgressValue', {
            scanned: status.scannedFiles,
            indexed: status.indexedFiles,
            skipped: status.skippedFiles,
          })
        : null,
    },
    {
      label: t('workbench.aiIndexDetailsIndexedAt'),
      value: formatProjectAiIndexTimestamp(locale, status?.indexedAt),
    },
    {
      label: t('workbench.aiIndexDetailsStartedAt'),
      value: formatProjectAiIndexTimestamp(locale, status?.startedAt),
    },
    {
      label: t('workbench.aiIndexDetailsUpdatedAt'),
      value: formatProjectAiIndexTimestamp(locale, status?.updatedAt),
    },
    {
      label: t('workbench.aiIndexDetailsPackageName'),
      value: status?.packageName,
    },
    {
      label: t('workbench.aiIndexDetailsPackageManager'),
      value: status?.packageManager,
    },
    {
      label: t('workbench.aiIndexDetailsKeyFiles'),
      value: status ? String(status.keyFileCount) : null,
    },
    {
      label: t('workbench.aiIndexDetailsCommands'),
      value: status ? String(status.likelyCommandCount) : null,
    },
    {
      label: t('workbench.aiIndexDetailsSourceRoots'),
      value: status ? String(status.sourceRootCount) : null,
    },
    {
      label: t('workbench.aiIndexDetailsLanguages'),
      value: status && !isEmpty(status.languages) ? status.languages.join(', ') : null,
    },
    ...(status?.codeIndex
      ? [
          {
            label: t('workbench.aiIndexDetailsCodeIndexProvider'),
            value: `${status.codeIndex.providerLabel} (${status.codeIndex.providerId})`,
          },
          {
            label: t('workbench.aiIndexDetailsCodeIndexVersion'),
            value: status.codeIndex.version,
          },
          {
            label: t('workbench.aiIndexDetailsCodeIndexInitialized'),
            value: formatProjectAiIndexBoolean(status.codeIndex.initialized, t),
          },
          {
            label: t('workbench.aiIndexDetailsCodeIndexSkipped'),
            value: status.codeIndex.skipped ? formatProjectAiIndexBoolean(true, t) : null,
          },
          {
            label: t('workbench.aiIndexDetailsCodeIndexWatching'),
            value: formatProjectAiIndexBoolean(status.codeIndex.watching, t),
          },
          {
            label: t('workbench.aiIndexDetailsCodeGraphStats'),
            value: t('workbench.aiIndexDetailsCodeGraphStatsValue', {
              files: status.codeIndex.fileCount,
              nodes: status.codeIndex.nodeCount,
              edges: status.codeIndex.edgeCount,
            }),
          },
          {
            label: t('workbench.aiIndexDetailsCodeIndexFrameworks'),
            value: !isEmpty(status.codeIndex.frameworks)
              ? status.codeIndex.frameworks.join(', ')
              : null,
          },
          {
            label: t('workbench.aiIndexDetailsCodeIndexBackend'),
            value: status.codeIndex.backend,
          },
          {
            label: t('workbench.aiIndexDetailsCodeIndexJournal'),
            value: status.codeIndex.journalMode,
          },
          {
            label: t('workbench.aiIndexDetailsCodeIndexPendingFiles'),
            value: String(status.codeIndex.pendingFileCount),
          },
          {
            label: t('workbench.aiIndexDetailsCodeIndexLastError'),
            value: status.codeIndex.lastError,
          },
        ]
      : []),
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={styles.aiIndexDetailsDialog}>
        <DialogHeader>
          <DialogTitle>{t('workbench.aiIndexDetailsTitle')}</DialogTitle>
        </DialogHeader>
        <div className={styles.aiIndexDetailsBody}>
          <dl className={styles.aiIndexDetailsGrid}>
            {rows.map((row) => (
              <div key={row.label} className={styles.aiIndexDetailsRow}>
                <dt>{row.label}</dt>
                <dd>{row.value || t('workbench.aiIndexDetailsEmpty')}</dd>
              </div>
            ))}
          </dl>
          {!!status?.error && (
            <div className={styles.aiIndexDetailsError}>
              <strong>{t('workbench.aiIndexDetailsError')}</strong>
              <span>{status.error}</span>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button disabled={actionDisabled} onClick={onStartProjectAiIndex}>
            {running
              ? t('workbench.aiIndexing')
              : getProjectAiIndexDetailsActionLabel(status, skipped, t)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function formatProjectAiIndexBoolean(value: boolean, t: ReturnType<typeof useWorkbenchI18n>['t']): string {
  return value ? t('workbench.aiIndexDetailsYes') : t('workbench.aiIndexDetailsNo')
}

function formatProjectAiIndexTimestamp(
  locale: string,
  timestamp: LooseOptional<number>
): Nullable<string> {
  if (!timestamp) return null

  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp)
}

function getProjectAiIndexDetailsStatusLabel(
  status: Nullable<WorkbenchProjectAiIndexStatus>,
  skipped: boolean,
  t: ReturnType<typeof useWorkbenchI18n>['t']
): string {
  if (!status) return t('workbench.aiIndexPending')

  if (status.status === 'ready') return t('workbench.aiIndexReady')

  const statusLabelByStatus: Partial<Record<WorkbenchProjectAiIndexStatus['status'], string>> = {
    failed: t('workbench.aiIndexFailed'),
    indexing: t('workbench.aiIndexing'),
  }

  return (
    statusLabelByStatus[status.status] ??
    (skipped ? t('workbench.aiIndexSkipped') : t('workbench.aiIndexPending'))
  )
}

function getProjectAiIndexDetailsPhaseLabel(
  phase: WorkbenchProjectAiIndexStatus['phase'],
  t: ReturnType<typeof useWorkbenchI18n>['t']
): string {
  switch (phase) {
    case 'scanning-project':
      return t('workbench.aiIndexPreparing')
    case 'building-codegraph':
      return t('workbench.aiIndexBuildingCodeGraph')
    case 'syncing-knowledge':
      return t('workbench.aiIndexSyncingKnowledge')
    case 'writing-memory':
      return t('workbench.aiIndexWritingMemory')
    case 'ready':
      return t('workbench.aiIndexReady')
    case 'failed':
      return t('workbench.aiIndexFailed')
    default:
      return t('workbench.aiIndexPending')
  }
}

function getProjectAiIndexDetailsActionLabel(
  status: Nullable<WorkbenchProjectAiIndexStatus>,
  skipped: boolean,
  t: ReturnType<typeof useWorkbenchI18n>['t']
): string {
  switch (status?.status) {
    case 'ready':
      return t('workbench.aiIndexRewarm')
    case 'failed':
      return t('workbench.aiIndexRetry')
    default:
      return skipped ? t('workbench.aiIndexWarmSkipped') : t('workbench.aiIndexWarm')
  }
}
