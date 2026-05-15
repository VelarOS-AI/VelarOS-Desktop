import { useI18n } from '@/i18n/core/I18nProvider'

export function useIsChinese(): boolean {
  return useI18n().locale === 'zh-CN'
}
