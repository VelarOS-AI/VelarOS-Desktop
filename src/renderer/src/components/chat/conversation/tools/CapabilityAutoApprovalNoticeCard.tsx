import { memo, type ReactElement } from 'react'
import { CheckIcon, GearIcon } from '@phosphor-icons/react'
import { type ContentBlock } from '@velaros-ai/agent/protocol'
import { ActionCardIconButton, InteractionSuggestionCard } from '@velaros-ai/ui'
import { useNavigate } from 'react-router-dom'

import { useI18n } from '@/i18n'

function CapabilityAutoApprovalNoticeCardInner(_props: {
  block: Extract<ContentBlock, { type: 'capability-auto-approval' }>
}): ReactElement {
  const { t } = useI18n()
  const navigate = useNavigate()

  return (
    <InteractionSuggestionCard
      tone="success"
      icon={<CheckIcon size={17} weight="bold" />}
      title={t('capabilityAutoApproval.title')}
      description={t('capabilityAutoApproval.description')}
      actions={
        <ActionCardIconButton
          label={t('capabilityAutoApproval.goToSettings')}
          onClick={() => void navigate('/settings?tab=permissions')}
        >
          <GearIcon size={15} weight="bold" />
        </ActionCardIconButton>
      }
    />
  )
}

export const CapabilityAutoApprovalNoticeCard = memo(CapabilityAutoApprovalNoticeCardInner)
CapabilityAutoApprovalNoticeCard.displayName = 'CapabilityAutoApprovalNoticeCard'
