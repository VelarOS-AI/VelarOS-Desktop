import type { ComponentLibrarySection, ComponentLibraryEntry } from '../models/componentLibraryTypes'
import type { I18nContextValue } from '@/i18n/core/i18n.shared'

/** Same as `useI18n().t` — used by page subcomponents. */
export type ComponentLibraryTranslate = I18nContextValue['t']

export interface ComponentLibraryListEntry {
  section: ComponentLibrarySection
  entry: ComponentLibraryEntry
}
