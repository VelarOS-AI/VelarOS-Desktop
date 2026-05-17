import { CheckIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { ActionCard } from '@velaros/ui-velar'

import { type ContentBlock } from '@shared/types'
import { useI18n } from '@/i18n/core/I18nProvider'

export function WorkspaceAutoApprovalNoticeCard({
  block,
  formatPathForDisplay,
}: {
  block: Extract<ContentBlock, { type: 'workspace-auto-approval' }>
  formatPathForDisplay?: (path: string) => string
}): ReactElement {
  const { t } = useI18n()
  const notice = block.notice
  const displayPath = formatPathForDisplay?.(notice.path) ?? notice.path
  const detail = [
    notice.message || t('workspaceAutoApproval.description'),
    displayPath,
    notice.reason,
  ]
    .filter((value) => !!value)
    .join(' · ')

  return (
    <ActionCard
      tone="success"
      icon={<CheckIcon size={17} weight="bold" />}
      title={t('workspaceAutoApproval.title')}
      description={detail}
    />
  )
}
