/**
 * 工作台「项目 AI 索引详情」对话框：展示索引状态、阶段、进度与 code index 诊断信息。
 * 从 WorkbenchPage 抽出，复用同一份 WorkbenchPage.module.css，无视觉/行为变化。
 */
import { type ReactElement } from 'react'

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros/ui-foundation'

import type { WorkbenchProjectAiIndexStatus } from '@shared/types'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export function ProjectAiIndexDetailsDialog({
  open,
  projectName,
  projectRoot,
  status,
  skipped,
  isStarting,
  onOpenChange,
  onOpenProjectMemory,
  onStartProjectAiIndex,
}: {
  open: boolean
  projectName: string
  projectRoot: string
  status: Nullable<WorkbenchProjectAiIndexStatus>
  skipped: boolean
  isStarting: boolean
  onOpenChange: (open: boolean) => void
  onOpenProjectMemory: () => void
  onStartProjectAiIndex: () => void
}): ReactElement {
  const { locale, t } = useI18n()
  const running = isStarting || status?.status === 'indexing'
  const actionDisabled = running || status?.status === 'disabled'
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
      label: t('workbench.aiIndexDetailsMemoryId'),
      value: status?.memoryId,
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
      value: status && !status.languages.isEmpty ? status.languages.join(', ') : null,
    },
    ...(status?.codeIndex
      ? [
          {
            label: 'Code index provider',
            value: `${status.codeIndex.providerLabel} (${status.codeIndex.providerId})`,
          },
          {
            label: 'Code index version',
            value: status.codeIndex.version,
          },
          {
            label: 'Code index initialized',
            value: status.codeIndex.initialized ? 'yes' : 'no',
          },
          {
            label: 'Code index skipped (below line threshold)',
            value: status.codeIndex.skipped ? 'yes' : null,
          },
          {
            label: 'Code index watching',
            value: status.codeIndex.watching ? 'yes' : 'no',
          },
          {
            label: 'Code graph stats',
            value: `${status.codeIndex.fileCount} files / ${status.codeIndex.nodeCount} nodes / ${status.codeIndex.edgeCount} edges`,
          },
          {
            label: 'Code index frameworks',
            value:
              !status.codeIndex.frameworks.isEmpty
                ? status.codeIndex.frameworks.join(', ')
                : null,
          },
          {
            label: 'Code index backend',
            value: status.codeIndex.backend,
          },
          {
            label: 'Code index journal',
            value: status.codeIndex.journalMode,
          },
          {
            label: 'Code index pending files',
            value: String(status.codeIndex.pendingFileCount),
          },
          {
            label: 'Code index last error',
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
          <DialogDescription>
            {t('workbench.aiIndexDetailsDescription', { project: projectName })}
          </DialogDescription>
        </DialogHeader>
        <div className={styles.aiIndexDetailsBody}>
          <div className={styles.aiIndexDetailsProject}>
            <span>{projectName}</span>
            <code>{projectRoot}</code>
          </div>
          <dl className={styles.aiIndexDetailsGrid}>
            {rows.map((row) => (
              <div key={row.label} className={styles.aiIndexDetailsRow}>
                <dt>{row.label}</dt>
                <dd>{row.value || t('workbench.aiIndexDetailsEmpty')}</dd>
              </div>
            ))}
          </dl>
          {status?.error ? (
            <div className={styles.aiIndexDetailsError}>
              <strong>{t('workbench.aiIndexDetailsError')}</strong>
              <span>{status.error}</span>
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onOpenProjectMemory}>
            {t('workbench.openProjectMemory')}
          </Button>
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

function formatProjectAiIndexTimestamp(
  locale: string,
  timestamp: LooseOptional<number>
): Nullable<string> {
  if (!timestamp) {
    return null
  }

  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp)
}

function getProjectAiIndexDetailsStatusLabel(
  status: Nullable<WorkbenchProjectAiIndexStatus>,
  skipped: boolean,
  t: ReturnType<typeof useI18n>['t']
): string {
  if (!status) {
    return t('workbench.aiIndexPending')
  }

  if (status.status === 'ready') {
    return status.autoMemoryEnabled
      ? t('workbench.aiIndexReady')
      : t('workbench.aiIndexReadyReadonly')
  }

  const statusLabelByStatus: Partial<Record<WorkbenchProjectAiIndexStatus['status'], string>> = {
    disabled: t('workbench.aiIndexOff'),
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
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (phase) {
    case 'scanning-project':
      return t('workbench.aiIndexPreparing')
    case 'syncing-knowledge':
      return t('workbench.aiIndexSyncingKnowledge')
    case 'writing-memory':
      return t('workbench.aiIndexWritingMemory')
    case 'ready':
      return t('workbench.aiIndexReady')
    case 'failed':
      return t('workbench.aiIndexFailed')
    case 'disabled':
      return t('workbench.aiIndexOff')
    default:
      return t('workbench.aiIndexPending')
  }
}

function getProjectAiIndexDetailsActionLabel(
  status: Nullable<WorkbenchProjectAiIndexStatus>,
  skipped: boolean,
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (status?.status) {
    case 'ready':
      return t('workbench.aiIndexRewarm')
    case 'failed':
      return t('workbench.aiIndexRetry')
    case 'disabled':
      return t('workbench.aiIndexOff')
    default:
      return skipped ? t('workbench.aiIndexWarmSkipped') : t('workbench.aiIndexWarm')
  }
}
