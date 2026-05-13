import { createElement } from 'react'
import {
  ArchiveBoxIcon,
  ArrowClockwiseIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { MemoryIndexStatuses, MemoryKinds } from '@shared/constants/storage'
import type { MemoryRecord } from '@shared/types'
import {
  KIND_KEYS,
  STATUS_KEYS,
  getStatusBadgeVariant,
  type MemoryFeedback,
  type MemoryFilterKind,
  type MemoryListItem,
  type MemoryOverviewAction,
  type MemoryOverviewPanelProps,
  type MemoryRecordDetailBadge,
  type MemoryRecordDetailProps,
  type MemoryRecordDetailSection,
  type MemoryRecordDetailValue,
  type MemoryRecordListBadge,
  type MemoryRecordListItem,
  type MemoryRecordListPillTone,
  type MemoryRecordListProps,
} from '@components/business/memory'
import type { MessageKey } from '@/i18n'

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

function memoryListPillToneForIndexStatus(status: MemoryRecord['indexStatus']): MemoryRecordListPillTone {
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
  selectedId: string | null
  loading: boolean
  emptyStateKey: MessageKey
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
  memory: MemoryListItem | null
  submitting: boolean
  t: Translate
  onEdit: (memory: MemoryRecord) => void
  onReindex: (memory: MemoryRecord) => Promise<void>
  onToggleArchive: (memory: MemoryRecord, archived: boolean) => Promise<void>
  onDelete: (memory: MemoryRecord) => void
}

export function createMemoryOverviewPanelProps({
  query,
  loading,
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
  emptyStateKey,
  locale,
  t,
  onSelect,
}: CreateMemoryRecordListViewOptions): MemoryRecordListView {
  const items: MemoryRecordListItem[] = memories.map((memory) => ({
    id: memory.id,
    title: memory.title,
    summary: memory.snippet || memory.summary || memory.content,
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
    ],
  }))

  return {
    title: t('memory.listTitle'),
    meta: loading ? t('memory.loading') : t('memory.listCount', { count: memories.length }),
    records: {
      items,
      selectedId,
      emptyLabel: t(emptyStateKey),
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
  onDelete,
}: CreateMemoryRecordDetailPropsOptions): MemoryRecordDetailProps {
  const shouldShowBadges = !!memory && (
    memory.archived || memory.indexStatus !== MemoryIndexStatuses.READY
  )
  const badges: MemoryRecordDetailBadge[] =
    memory && shouldShowBadges
      ? [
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
  const value: MemoryRecordDetailValue | null = memory
    ? {
        title: memory.title,
        badges,
        actions: [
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
        tagSection: memory.tags.length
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
