import { createElement } from 'react'
import {
  ArchiveBoxIcon,
  ArrowClockwiseIcon,
  CheckCircleIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from '@phosphor-icons/react'

import {
  isMemoryTemplateCategory,
  isMemoryTemplateSensitivity,
  isMemoryTemplateSubtype,
} from '@velaros/core/memory/memoryTemplateContract'

import { MemoryIndexStatuses, MemoryKinds } from '@shared/constants/storage'
import type { MemoryRecord } from '@shared/types'
import {
  getStatusBadgeVariant,
  KIND_KEYS,
  type MemoryFeedback,
  type MemoryFilterKind,
  type MemoryListItem,
  type MemoryOverviewAction,
  type MemoryOverviewPanelProps,
  type MemoryRecordDetailAction,
  type MemoryRecordDetailBadge,
  type MemoryRecordDetailProps,
  type MemoryRecordDetailSection,
  type MemoryRecordDetailValue,
  type MemoryRecordListBadge,
  type MemoryRecordListItem,
  type MemoryRecordListPillTone,
  type MemoryRecordListProps,
  STATUS_KEYS,
} from '@components/business/memory'
import type { MessageKey } from '@/i18n'
import {
  getMemoryWorkspaceRoot,
  readMemoryMetaString,
  shortWorkspaceFolderLabel,
} from '@/utils/memory/memoryWorkspaceBinding'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

function memoryListPillToneForKind(kind: MemoryRecord['kind']): MemoryRecordListPillTone {
  switch (kind) {
    case MemoryKinds.SESSION:
      return 'kind-session'
    case MemoryKinds.USER:
      return 'kind-user'
    case MemoryKinds.PROJECT:
      return 'kind-project'
    case MemoryKinds.TASK:
      return 'kind-task'
    default:
      return 'kind-user'
  }
}

function memoryListPillToneForIndexStatus(
  status: MemoryRecord['indexStatus']
): MemoryRecordListPillTone {
  switch (status) {
    case MemoryIndexStatuses.PENDING:
      return 'index-pending'
    case MemoryIndexStatuses.PARTIAL:
      return 'index-partial'
    case MemoryIndexStatuses.FAILED:
      return 'index-failed'
    default:
      return 'index-pending'
  }
}

function isCodingReviewCandidate(memory: MemoryRecord): boolean {
  return (
    memory.source === 'agent:coding-memory-candidate' &&
    memory.metadata.reviewState === 'needs_review'
  )
}

function memoryTemplateCategoryKey(value: unknown): Nullable<MessageKey> {
  if (!isMemoryTemplateCategory(value)) {
    return null
  }

  switch (value) {
    case 'semantic':
      return 'memory.templateCategorySemantic'
    case 'episodic':
      return 'memory.templateCategoryEpisodic'
    case 'procedural':
      return 'memory.templateCategoryProcedural'
    default:
      return null
  }
}

function memoryTemplateSubtypeKey(value: unknown): Nullable<MessageKey> {
  if (!isMemoryTemplateSubtype(value)) {
    return null
  }

  switch (value) {
    case 'preference':
      return 'memory.templateSubtypePreference'
    case 'stable_fact':
      return 'memory.templateSubtypeStableFact'
    case 'project_decision':
      return 'memory.templateSubtypeProjectDecision'
    case 'task_state':
      return 'memory.templateSubtypeTaskState'
    case 'procedure':
      return 'memory.templateSubtypeProcedure'
    case 'correction':
      return 'memory.templateSubtypeCorrection'
    case 'entity_profile':
      return 'memory.templateSubtypeEntityProfile'
    case 'qa_summary':
      return 'memory.templateSubtypeQaSummary'
    case 'coding_session':
      return 'memory.templateSubtypeCodingSession'
    default:
      return null
  }
}

function memoryTemplateSensitivityKey(value: unknown): Nullable<MessageKey> {
  if (!isMemoryTemplateSensitivity(value)) {
    return null
  }

  switch (value) {
    case 'public':
      return 'memory.templateSensitivityPublic'
    case 'internal':
      return 'memory.templateSensitivityInternal'
    case 'personal':
      return 'memory.templateSensitivityPersonal'
    case 'secret_candidate':
      return 'memory.templateSensitivitySecretCandidate'
    default:
      return null
  }
}

function readMemoryMetaNumber(value: unknown): Nullable<number> {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function formatMemoryConfidence(value: unknown): Nullable<string> {
  const confidence = readMemoryMetaNumber(value)
  if (confidence == null) {
    return null
  }

  return `${Math.round(Math.max(0, Math.min(1, confidence)) * 100)}%`
}

function readMemoryMetaTimestamp(value: unknown): Nullable<number> {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value
  }

  if (typeof value === 'string' && value.trim()) {
    const timestamp = new Date(value.trim()).getTime()
    return Number.isFinite(timestamp) ? timestamp : null
  }

  return null
}

function formatMemoryMetaTimestamp(value: unknown): Nullable<string> {
  const timestamp = readMemoryMetaTimestamp(value)
  if (timestamp == null) {
    return null
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp)
}

function countMemoryEvidence(value: unknown): number {
  return Array.isArray(value)
    ? value.filter((item) => !!item && typeof item === 'object' && !Array.isArray(item)).length
    : 0
}

function buildTemplateDetailLines(memory: MemoryRecord, t: Translate): string[] {
  const categoryKey = memoryTemplateCategoryKey(memory.metadata.memoryCategory)
  const subtypeKey = memoryTemplateSubtypeKey(memory.metadata.memorySubtype)
  const sensitivityKey = memoryTemplateSensitivityKey(memory.metadata.sensitivity)
  const confidence = formatMemoryConfidence(memory.metadata.confidence)
  const mergeKey = readMemoryMetaString(memory.metadata.mergeKey)
  const reviewAfter = formatMemoryMetaTimestamp(memory.metadata.reviewAfter)
  const expiresAt = formatMemoryMetaTimestamp(memory.metadata.expiresAt)
  const evidenceCount = countMemoryEvidence(memory.metadata.evidence)

  return [
    categoryKey ? `${t('memory.templateCategory')}: ${t(categoryKey)}` : null,
    subtypeKey ? `${t('memory.templateSubtype')}: ${t(subtypeKey)}` : null,
    confidence ? `${t('memory.templateConfidence')}: ${confidence}` : null,
    sensitivityKey ? `${t('memory.templateSensitivity')}: ${t(sensitivityKey)}` : null,
    mergeKey ? `${t('memory.templateMergeKey')}: ${mergeKey}` : null,
    reviewAfter ? `${t('memory.templateReviewAfter')}: ${reviewAfter}` : null,
    expiresAt ? `${t('memory.templateExpiresAt')}: ${expiresAt}` : null,
    evidenceCount > 0 ? `${t('memory.templateEvidence')}: ${evidenceCount}` : null,
  ].filter((line): line is string => !!line)
}

interface CreateMemoryOverviewPanelOptions {
  query: string
  loading: boolean
  submitting: boolean
  feedback: MemoryFeedback
  t: Translate
  onQueryChange: (value: string) => void
  onCreate: () => void
}

interface CreateMemoryRecordListViewOptions {
  memories: MemoryListItem[]
  selectedId: Nullable<string>
  loading: boolean
  emptyLabel: string
  locale: string
  t: Translate
  onSelect: (id: string) => void
}

export interface MemoryRecordListView {
  title: string
  meta: string
  records: MemoryRecordListProps
}

interface CreateMemoryRecordDetailPropsOptions {
  memory: Nullable<MemoryListItem>
  submitting: boolean
  t: Translate
  onEdit: (memory: MemoryRecord) => void
  onReindex: (memory: MemoryRecord) => Promise<void>
  onToggleArchive: (memory: MemoryRecord, archived: boolean) => Promise<void>
  onApproveCandidate: (memory: MemoryRecord) => Promise<void>
  onDelete: (memory: MemoryRecord) => void
}

export function createMemoryOverviewPanelProps({
  query,
  submitting,
  feedback,
  t,
  onQueryChange,
  onCreate,
}: CreateMemoryOverviewPanelOptions): MemoryOverviewPanelProps<MemoryFilterKind> {
  const actions: MemoryOverviewAction[] = [
    {
      id: 'create',
      label: t('memory.create'),
      icon: createElement(PlusIcon, { size: 14 }),
      disabled: submitting,
      variant: 'default',
      onClick: onCreate,
    },
  ]

  return {
    query: {
      value: query,
      placeholder: t('memory.searchPlaceholder'),
      onChange: onQueryChange,
    },
    actions,
    feedback: feedback.message ? { tone: feedback.tone, message: feedback.message } : null,
  }
}

export function createMemoryRecordListView({
  memories,
  selectedId,
  loading,
  emptyLabel,
  locale,
  t,
  onSelect,
}: CreateMemoryRecordListViewOptions): MemoryRecordListView {
  const items: MemoryRecordListItem[] = memories.map((memory) => {
    const workspaceRoot = getMemoryWorkspaceRoot(memory)
    const sourceWorkspaceFolder = workspaceRoot ? shortWorkspaceFolderLabel(workspaceRoot) : null
    const sourceWorkspaceTitle = workspaceRoot
    const sourceRecord = memory.source.trim()
    const sourceSortKey = `${sourceRecord}\u0001${sourceWorkspaceFolder ?? ''}`
    const categoryKey = memoryTemplateCategoryKey(memory.metadata.memoryCategory)
    const subtypeKey = memoryTemplateSubtypeKey(memory.metadata.memorySubtype)
    const sensitivityKey = memoryTemplateSensitivityKey(memory.metadata.sensitivity)
    const confidence = formatMemoryConfidence(memory.metadata.confidence)

    return {
      id: memory.id,
      title: memory.title,
      summary: memory.snippet || memory.summary || memory.content,
      sourceRecord,
      sourceWorkspaceFolder,
      sourceWorkspaceTitle,
      sourceSortKey,
      sortTitle: memory.title,
      sortUpdatedAt: memory.updatedAt,
      archived: memory.archived,
      badges: [
        {
          id: 'kind',
          label: t(KIND_KEYS[memory.kind]),
          variant: 'secondary',
          pillTone: memoryListPillToneForKind(memory.kind),
        },
        ...(categoryKey
          ? [
              {
                id: 'template-category',
                label: t(categoryKey),
                variant: 'outline',
              } satisfies MemoryRecordListBadge,
            ]
          : []),
        ...(subtypeKey
          ? [
              {
                id: 'template-subtype',
                label: t(subtypeKey),
                variant: 'outline',
              } satisfies MemoryRecordListBadge,
            ]
          : []),
        ...(sensitivityKey && memory.metadata.sensitivity !== 'internal'
          ? [
              {
                id: 'template-sensitivity',
                label: t(sensitivityKey),
                variant:
                  memory.metadata.sensitivity === 'secret_candidate' ? 'destructive' : 'outline',
              } satisfies MemoryRecordListBadge,
            ]
          : []),
        ...(memory.indexStatus !== MemoryIndexStatuses.READY
          ? [
              {
                id: 'index-status',
                label: t(STATUS_KEYS[memory.indexStatus]),
                variant: getStatusBadgeVariant(memory.indexStatus),
                pillTone: memoryListPillToneForIndexStatus(memory.indexStatus),
              } satisfies MemoryRecordListBadge,
            ]
          : []),
        ...(isCodingReviewCandidate(memory)
          ? [
              {
                id: 'review-candidate',
                label: t('memory.candidateBadge'),
                variant: 'secondary',
                pillTone: 'index-pending',
              } satisfies MemoryRecordListBadge,
            ]
          : []),
        ...(memory.archived
          ? [
              {
                id: 'archived',
                label: t('memory.archivedBadge'),
                variant: 'secondary',
                pillTone: 'archived',
              } satisfies MemoryRecordListBadge,
            ]
          : []),
      ],
      footerItems: [
        new Intl.DateTimeFormat(locale, {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(memory.updatedAt),
        ...(confidence ? [t('memory.templateConfidenceShort', { value: confidence })] : []),
      ],
    }
  })

  return {
    title: t('memory.listTitle'),
    meta: loading ? t('memory.loading') : t('memory.listCount', { count: memories.length }),
    records: {
      items,
      selectedId,
      emptyLabel,
      loading,
      loadingSlot: t('memory.loading'),
      onSelect,
    },
  }
}

export function createMemoryRecordDetailProps({
  memory,
  submitting,
  t,
  onEdit,
  onReindex,
  onToggleArchive,
  onApproveCandidate,
  onDelete,
}: CreateMemoryRecordDetailPropsOptions): MemoryRecordDetailProps {
  const isReviewCandidate = memory ? isCodingReviewCandidate(memory) : false
  const categoryKey = memory ? memoryTemplateCategoryKey(memory.metadata.memoryCategory) : null
  const subtypeKey = memory ? memoryTemplateSubtypeKey(memory.metadata.memorySubtype) : null
  const sensitivityKey = memory ? memoryTemplateSensitivityKey(memory.metadata.sensitivity) : null
  const shouldShowBadges =
    !!memory &&
    (isReviewCandidate ||
      memory.archived ||
      memory.indexStatus !== MemoryIndexStatuses.READY ||
      !!categoryKey ||
      !!subtypeKey ||
      !!sensitivityKey)
  const badges: MemoryRecordDetailBadge[] =
    memory && shouldShowBadges
      ? [
          ...(categoryKey
            ? [
                {
                  id: 'template-category',
                  label: t(categoryKey),
                  variant: 'outline',
                } satisfies MemoryRecordDetailBadge,
              ]
            : []),
          ...(subtypeKey
            ? [
                {
                  id: 'template-subtype',
                  label: t(subtypeKey),
                  variant: 'outline',
                } satisfies MemoryRecordDetailBadge,
              ]
            : []),
          ...(sensitivityKey && memory.metadata.sensitivity !== 'internal'
            ? [
                {
                  id: 'template-sensitivity',
                  label: t(sensitivityKey),
                  variant:
                    memory.metadata.sensitivity === 'secret_candidate' ? 'destructive' : 'outline',
                } satisfies MemoryRecordDetailBadge,
              ]
            : []),
          ...(isReviewCandidate
            ? [
                {
                  id: 'review-candidate',
                  label: t('memory.candidateBadge'),
                  variant: 'secondary',
                  pillTone: 'index-pending',
                } satisfies MemoryRecordDetailBadge,
              ]
            : []),
          ...(memory.indexStatus !== MemoryIndexStatuses.READY
            ? [
                {
                  id: 'index-status',
                  label: t(STATUS_KEYS[memory.indexStatus]),
                  variant: getStatusBadgeVariant(memory.indexStatus),
                  pillTone: memoryListPillToneForIndexStatus(memory.indexStatus),
                } satisfies MemoryRecordDetailBadge,
              ]
            : []),
          ...(memory.archived
            ? [
                {
                  id: 'archived',
                  label: t('memory.archivedBadge'),
                  variant: 'secondary',
                  pillTone: 'archived',
                } satisfies MemoryRecordDetailBadge,
              ]
            : []),
        ]
      : []
  const sections: MemoryRecordDetailSection[] = memory
    ? [
        ...(memory.summary
          ? [
              {
                id: 'summary',
                label: t('memory.summary'),
                content: memory.summary,
              } satisfies MemoryRecordDetailSection,
            ]
          : []),
        ...(memory.snippet
          ? [
              {
                id: 'snippet',
                label: t('memory.snippet'),
                content: memory.snippet,
              } satisfies MemoryRecordDetailSection,
            ]
          : []),
        ...(() => {
          const lines = buildTemplateDetailLines(memory, t)
          return !lines.isEmpty
            ? [
                {
                  id: 'template',
                  label: t('memory.template'),
                  content: lines.join('\n'),
                  tone: 'code',
                } satisfies MemoryRecordDetailSection,
              ]
            : []
        })(),
        {
          id: 'content',
          label: t('memory.content'),
          content: memory.content,
          tone: 'code',
        },
        ...(memory.indexError
          ? [
              {
                id: 'index-error',
                label: t('memory.indexError'),
                content: memory.indexError,
                tone: 'error',
              } satisfies MemoryRecordDetailSection,
            ]
          : []),
      ]
    : []
  const value: Nullable<MemoryRecordDetailValue> = memory
    ? {
        title: memory.title,
        badges,
        actions: [
          ...(isReviewCandidate
            ? [
                {
                  id: 'approve-candidate',
                  label: t('memory.approveCandidate'),
                  icon: createElement(CheckCircleIcon, { size: 14 }),
                  disabled: submitting,
                  onClick: () => {
                    void onApproveCandidate(memory)
                  },
                } satisfies MemoryRecordDetailAction,
              ]
            : []),
          {
            id: 'edit',
            label: t('memory.edit'),
            icon: createElement(PencilSimpleIcon, { size: 14 }),
            disabled: submitting,
            onClick: () => onEdit(memory),
          },
          {
            id: 'reindex',
            label: t('memory.reindexSingle'),
            icon: createElement(ArrowClockwiseIcon, { size: 14 }),
            disabled: submitting,
            onClick: () => {
              void onReindex(memory)
            },
          },
          {
            id: 'archive',
            label: t(memory.archived ? 'memory.restore' : 'memory.archive'),
            icon: createElement(ArchiveBoxIcon, { size: 14 }),
            disabled: submitting,
            onClick: () => {
              void onToggleArchive(memory, !memory.archived)
            },
          },
          {
            id: 'delete',
            label: t('memory.delete'),
            icon: createElement(TrashIcon, { size: 14 }),
            disabled: submitting,
            variant: 'destructiveGhost',
            onClick: () => onDelete(memory),
          },
        ],
        sections,
        tagSection: !memory.tags.isEmpty
          ? {
              label: t('memory.tags'),
              tags: memory.tags,
            }
          : undefined,
      }
    : null

  return {
    value,
    emptyLabel: t('memory.selectPrompt'),
  }
}
