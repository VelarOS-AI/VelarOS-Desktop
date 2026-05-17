import type { I18nContextValue } from '@/i18n'

import type {
  ComponentLibraryEntry,
  ComponentLibrarySection,
} from '../models/componentLibraryTypes'

/** Same as `useI18n().t` — used by page subcomponents. */
export type ComponentLibraryTranslate = I18nContextValue['t']

export interface ComponentLibraryListEntry {
  section: ComponentLibrarySection
  entry: ComponentLibraryEntry
}
