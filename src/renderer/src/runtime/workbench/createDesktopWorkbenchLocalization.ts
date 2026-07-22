import type { WorkbenchI18nContextValue } from '@velaros/workbench/i18n'

import type { I18nContextValue, MessageKey } from '@/i18n'

export function createDesktopWorkbenchLocalization(
  i18n: I18nContextValue
): WorkbenchI18nContextValue {
  return {
    locale: i18n.locale,
    setLocale: i18n.setLocale,
    t: (key, params) => i18n.t(key as MessageKey, params),
  }
}
