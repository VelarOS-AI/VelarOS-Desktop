import type { MessageKey } from '@/i18n'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface ChatManualTestPrompt {
  id: string
  title: string
  description?: string
  prompt: string
}

export function buildChatManualTestPrompts(t: Translate): ChatManualTestPrompt[] {
  return [
    {
      id: 'workspace-package-read',
      title: t('chat.manualTestWorkspaceReadTitle'),
      description: t('chat.manualTestWorkspaceReadDescription'),
      prompt: t('chat.manualTestWorkspaceReadPrompt'),
    },
    {
      id: 'confirmation-card',
      title: t('chat.manualTestConfirmationTitle'),
      description: t('chat.manualTestConfirmationDescription'),
      prompt: t('chat.manualTestConfirmationPrompt'),
    },
    {
      id: 'high-risk-permission',
      title: t('chat.manualTestCapabilityTitle'),
      description: t('chat.manualTestCapabilityDescription'),
      prompt: t('chat.manualTestCapabilityPrompt'),
    },
  ]
}
