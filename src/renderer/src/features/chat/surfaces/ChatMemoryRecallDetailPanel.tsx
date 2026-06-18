import { type ReactElement, useMemo } from 'react'

import type { RecalledMemoryTrace } from '@velaros/core/types'

import {
  formatDateTime,
  MemoryRecordDetail,
  type MemoryRecordDetailValue,
} from '@components/business/memory'
import { formatRecalledMemoryCardTitle } from '@utils/chat/memoryRecallPresentation.utils'
import { useI18n } from '@/i18n'

import stageStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

interface ChatMemoryRecallDetailPanelProps {
  memory: RecalledMemoryTrace
}

function getRecalledMemorySourceRoleLabel(
  sourceRole: RecalledMemoryTrace['sourceRole'],
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (sourceRole) {
    case 'project':
      return t('chat.recalledMemorySourceProject')
    case 'task':
      return t('chat.recalledMemorySourceTask')
    case 'session':
      return t('chat.recalledMemorySourceSession')
  }
}

function buildRecalledMemoryDetailValue({
  locale,
  memory,
  sourceRoleLabel,
  title,
  t,
}: {
  locale: ReturnType<typeof useI18n>['locale']
  memory: RecalledMemoryTrace
  sourceRoleLabel: string
  title: string
  t: ReturnType<typeof useI18n>['t']
}): MemoryRecordDetailValue {
  const updatedAt = memory.updatedAt ? formatDateTime(locale, memory.updatedAt) : ''
  const summary = memory.summary || t('chat.recalledMemoryEmptySummary')
  const excerpt = memory.excerpt || summary
  const source = [sourceRoleLabel, memory.source].filter(isPresent).join(' · ')
  const sections: MemoryRecordDetailValue['sections'] = [
    {
      id: 'summary',
      label: t('chat.memoryCardSummary'),
      content: summary,
    },
    {
      id: 'excerpt',
      label: t('chat.recalledMemoryDetailExcerpt'),
      content: excerpt,
    },
    {
      id: 'source',
      label: t('chat.memoryCardSource'),
      content: source || sourceRoleLabel,
    },
    {
      id: 'kind',
      label: t('chat.memoryCardKind'),
      content: memory.kind || '-',
    },
    {
      id: 'updatedAt',
      label: t('chat.memoryCardSavedAt'),
      content: updatedAt || '-',
    },
    {
      id: 'id',
      label: t('chat.recalledMemoryDetailId'),
      content: <code className={stageStyles.memoryRecallDetailCode}>{memory.id}</code>,
      tone: 'code',
    },
  ]

  if (isNumber(memory.score)) {
    sections.splice(5, 0, {
      id: 'score',
      label: t('chat.recalledMemoryDetailScore'),
      content: memory.score.toFixed(2),
    })
  }

  return {
    title,
    badges: [
      { id: 'source-role', label: sourceRoleLabel },
      { id: 'kind', label: memory.kind || '-' },
    ],
    sections,
    tagSection: optionalWhen(!memory.tags.isEmpty, {
      label: t('chat.memoryCardTags'),
      tags: memory.tags,
    }),
  }
}

export function ChatMemoryRecallDetailPanel({
  memory,
}: ChatMemoryRecallDetailPanelProps): ReactElement {
  const { locale, t } = useI18n()
  const sourceRoleLabel = getRecalledMemorySourceRoleLabel(memory.sourceRole, t)
  const title = formatRecalledMemoryCardTitle(memory.title, sourceRoleLabel)
  const detailValue = useMemo(
    () =>
      buildRecalledMemoryDetailValue({
        locale,
        memory,
        sourceRoleLabel,
        title,
        t,
      }),
    [locale, memory, sourceRoleLabel, title, t]
  )

  return (
    <div className={stageStyles.memoryRecallStageBody}>
      <MemoryRecordDetail
        className={stageStyles.memoryRecallDetailRecord}
        value={detailValue}
        emptyLabel={t('chat.recalledMemoryEmptySummary')}
        surface="plain"
        embeddedInDialog
      />
    </div>
  )
}
