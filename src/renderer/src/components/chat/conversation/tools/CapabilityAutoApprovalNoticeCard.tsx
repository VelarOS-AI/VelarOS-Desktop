import { memo, type ReactElement } from 'react'
import { CheckIcon } from '@phosphor-icons/react'

import {
  InteractionSuggestionCard,
  PermissionsSettingsActionButton,
} from '@components/business/chat'

import { type ContentBlock } from '@velaros/core/types'
import { useI18n } from '@/i18n'

function CapabilityAutoApprovalNoticeCardInner(_props: {
  block: Extract<ContentBlock, { type: 'capability-auto-approval' }>
}): ReactElement {
  const { t } = useI18n()

  return (
    <InteractionSuggestionCard
      tone="success"
      icon={<CheckIcon size={17} weight="bold" />}
      title={t('capabilityAutoApproval.title')}
      description={t('capabilityAutoApproval.description')}
      actions={
        <PermissionsSettingsActionButton label={t('capabilityAutoApproval.goToSettings')} />
      }
    />
  )
}

export const CapabilityAutoApprovalNoticeCard = memo(CapabilityAutoApprovalNoticeCardInner)
CapabilityAutoApprovalNoticeCard.displayName = 'CapabilityAutoApprovalNoticeCard'
