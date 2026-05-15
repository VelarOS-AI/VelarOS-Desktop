import { CheckIcon, GearIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import { ActionCard, ActionCardIconButton } from '@velaros/ui-velar'

import { type ContentBlock } from '@shared/types'
import { useI18n } from '@/i18n/core/I18nProvider'

export function CapabilityAutoApprovalNoticeCard(_props: {
  block: Extract<ContentBlock, { type: 'capability-auto-approval' }>
}): ReactElement {
  const { t } = useI18n()
  const navigate = useNavigate()

  const handleGoToSettings = (): void => {
    void navigate('/settings?tab=permissions')
  }

  return (
    <ActionCard
      tone="success"
      icon={<CheckIcon size={17} weight="bold" />}
      title={t('capabilityAutoApproval.title')}
      description={t('capabilityAutoApproval.description')}
      actions={
        <ActionCardIconButton
          label={t('capabilityAutoApproval.goToSettings')}
          onClick={handleGoToSettings}
        >
          <GearIcon size={15} weight="bold" />
        </ActionCardIconButton>
      }
    />
  )
}
