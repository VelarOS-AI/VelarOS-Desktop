import { createElement } from 'react'
import {
  ArchiveBoxIcon,
  ArrowClockwiseIcon,
  DatabaseIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { MemoryIndexStatuses } from '@shared/constants/storage'
import type { MemoryRecord } from '@shared/types'
import {
  KIND_KEYS,
  MATCH_KEYS,
  STATUS_KEYS,
  formatDateTime,
  formatScore,
  getStatusBadgeVariant,
  type MemoryFeedback,
  type MemoryFilterKind,
  type MemoryListItem,
  type MemoryOverviewAction,
  type MemoryOverviewMetric,
  type MemoryOverviewPanelProps,
  type MemoryRecordDetailBadge,
  type MemoryRecordDetailProps,
  type MemoryRecordDetailSection,
  type MemoryRecordDetailValue,
  type MemoryRecordListBadge,
  type MemoryRecordListItem,
  type MemoryRecordListProps,
  type MemorySummaryCard,
} from '@/components/business/memory'
import type { MessageKey } from '@/i18n'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface CreateMemoryOverviewPanelOptions {
  query: string
  kindFilter: MemoryFilterKind
  includeArchived: boolean
  loading: boolean
  submitting: boolean
  kindOptions: MemoryOverviewPanelProps<MemoryFilterKind>['kindFilter']['options']
  summaryCards: MemorySummaryCard[]
  feedback: MemoryFeedback
  t: Translate
  onQueryChange: (value: string) => void
  onKindFilterChange: (value: MemoryFilterKind) => void
  onIncludeArchivedChange: (value: boolean) => void
  autoMemory: {
    checked: boolean
    saving: boolean
    onChange: (value: boolean) => void
  }
  onRefresh: () => Promise<void>
  onReindexBatch: () => Promise<void>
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
  kindFilter,
  includeArchived,
  loading,
  submitting,
  kindOptions,
  summaryCards,
  feedback,
  t,
  onQueryChange,
  onKindFilterChange,
  onIncludeArchivedChange,
  autoMemory,
  onRefresh,
  onReindexBatch,
  onCreate,
}: CreateMemoryOverviewPanelOptions): MemoryOverviewPanelProps<MemoryFilterKind> {
  const metrics: MemoryOverviewMetric[] = summaryCards.map((card) => ({
    id: card.label,
    label: card.label,
    value: card.value,
  }))
  const actions: MemoryOverviewAction[] = [
    {
      id: 'refresh',
      label: t('common.refresh'),
      icon: createElement(ArrowClockwiseIcon, { size: 14 }),
      disabled: loading || submitting,
      onClick: () => {
        void onRefresh()
      },
    },
    {
      id: 'reindex-batch',
      label: t('memory.reindexIssuesAction'),
      icon: createElement(DatabaseIcon, { size: 14 }),
      disabled: loading || submitting,
      onClick: () => {
        void onReindexBatch()
      },
    },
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
    kindFilter: {
      value: kindFilter,
      options: kindOptions,
      onChange: onKindFilterChange,
    },
    includeArchived: {
      checked: includeArchived,
      label: t('memory.includeArchived'),
      onChange: onIncludeArchivedChange,
    },
    autoMemory: {
      checked: autoMemory.checked,
      disabled: autoMemory.saving || submitting,
      label: t('memory.autoMemoryLabel'),
      description: t('memory.autoMemoryHint'),
      onChange: autoMemory.onChange,
    },
    actions,
    metrics,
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
    badges: [
      {
        id: 'kind',
        label: t(KIND_KEYS[memory.kind]),
        variant: 'outline',
      },
      ...(memory.indexStatus !== MemoryIndexStatuses.READY
        ? [
            {
              id: 'index-status',
              label: t(STATUS_KEYS[memory.indexStatus]),
              variant: getStatusBadgeVariant(memory.indexStatus),
            } satisfies MemoryRecordListBadge,
          ]
        : []),
      ...(memory.archived
        ? [
            {
              id: 'archived',
              label: t('memory.archivedBadge'),
              variant: 'secondary',
            } satisfies MemoryRecordListBadge,
          ]
        : []),
    ],
    footerItems: [
      formatDateTime(locale, memory.updatedAt),
      memory.matchType
        ? `${t(MATCH_KEYS[memory.matchType])}${
            formatScore(memory.score) ? ` · ${formatScore(memory.score)}` : ''
          }`
        : null,
    ].filter((item): item is string => typeof item === 'string' && item.length > 0),
  }))

  return {
    title: t('memory.listTitle'),
    meta: loading ? t('memory.loading') : t('memory.listCount', { count: memories.length }),
    records: {
      items,
      selectedId,
      emptyLabel: t(emptyStateKey),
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
                } satisfies MemoryRecordDetailBadge,
              ]
            : []),
          ...(memory.archived
            ? [
                {
                  id: 'archived',
                  label: t('memory.archivedBadge'),
                  variant: 'secondary',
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
            variant: 'destructive',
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
