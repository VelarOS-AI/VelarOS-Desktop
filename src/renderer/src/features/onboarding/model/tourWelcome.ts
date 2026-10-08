import { type TranslateParams } from '@/i18n/core/i18n.shared'
import { type MessageKey } from '@/i18n/messages/index'

type TourTranslate = (key: MessageKey, params?: TranslateParams) => string

function normalizeTourDisplayName(displayName?: string): string | undefined {
  const normalized = displayName?.trim().replace(/\s+/g, ' ')
  return normalized || undefined
}

export function resolveTourWelcomeTitle(t: TourTranslate, displayName?: string): string {
  const normalized = normalizeTourDisplayName(displayName)
  return normalized ? t('tour.welcomeTitleNamed', { name: normalized }) : t('tour.welcomeTitle')
}
