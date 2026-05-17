import { useI18n } from '@/i18n'

export function useIsChinese(): boolean {
  return useI18n().locale === 'zh-CN'
}
