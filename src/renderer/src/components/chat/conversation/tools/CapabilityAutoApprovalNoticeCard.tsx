import type { ReactElement } from 'react'
import { CheckIcon } from '@phosphor-icons/react'
import type { ContentBlock } from '@shared/types'
import { ActionCard } from '@/components/ui'
import { useI18n } from '@/i18n'
import { getToolCategoryLabel } from '@/utils/tool/toolPresentation.utils'

export function CapabilityAutoApprovalNoticeCard({
  block,
}: {
  block: Extract<ContentBlock, { type: 'capability-auto-approval' }>
}): ReactElement {
  const { locale, t } = useI18n()
  const notice = block.notice
  const categoryLabels = notice.categories.map((categoryId) =>
    getToolCategoryLabel(categoryId, locale, categoryId)
  )
  const detail = [
    notice.message || t('capabilityAutoApproval.description'),
    ...categoryLabels,
    ...notice.promptFeatures,
    notice.reason,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <ActionCard
      tone="success"
      icon={<CheckIcon size={17} weight="bold" />}
      title={t('capabilityAutoApproval.title')}
      description={detail}
    />
  )
}
