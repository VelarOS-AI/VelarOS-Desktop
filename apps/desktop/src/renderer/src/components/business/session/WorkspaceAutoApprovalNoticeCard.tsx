import { CheckIcon, GearIcon, XIcon } from '@phosphor-icons/react'
import { InteractionSuggestionCard } from '@velaros-ai/ui'
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import type { ProductConversationWorkspaceAutoApprovalNotice } from '@shared/conversation/ProductConversation'
import { ActionCardIconButton } from '@components/business/chat'
import { useI18n } from '@/i18n'

export interface WorkspaceAutoApprovalNoticeCardProps {
  notice?: ProductConversationWorkspaceAutoApprovalNotice
  formatPathForDisplay?: (path: string) => string
  /** 关闭回调（例如顶栏 dock 逐条关闭）；不传则不显示关闭按钮。 */
  onDismiss?: () => void
  className?: string
}

/** 工作区会话风险确认自动批准说明卡：保留用于旧消息兼容。 */
export function WorkspaceAutoApprovalNoticeCard({
  className,
  formatPathForDisplay,
  notice,
  onDismiss,
}: WorkspaceAutoApprovalNoticeCardProps): ReactElement {
  const { t } = useI18n()
  const navigate = useNavigate()
  const displayPath = notice ? (formatPathForDisplay?.(notice.path) ?? notice.path) : null
  const detail = notice
    ? [notice.message || t('workspaceAutoApproval.description'), displayPath, notice.reason]
        .filter((value) => !!value)
        .join(' · ')
    : t('workspaceAutoApproval.description')

  return (
    <InteractionSuggestionCard
      className={className}
      tone="success"
      icon={<CheckIcon size={17} weight="bold" />}
      title={t('workspaceAutoApproval.title')}
      description={detail}
      actions={
        <>
          <ActionCardIconButton
            label={t('workspaceAutoApproval.goToSettings')}
            onClick={(event) => {
              event.stopPropagation()
              void navigate('/settings?tab=permissions')
            }}
          >
            <GearIcon size={15} weight="bold" />
          </ActionCardIconButton>
          {!!onDismiss && (
            <ActionCardIconButton
              label={t('sessionStickyDock.dismissAria')}
              title={t('sessionStickyDock.dismissAria')}
              onClick={(event) => {
                event.stopPropagation()
                onDismiss()
              }}
            >
              <XIcon size={15} weight="bold" />
            </ActionCardIconButton>
          )}
        </>
      }
    />
  )
}
