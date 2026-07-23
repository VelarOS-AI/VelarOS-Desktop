import type {
  ComponentLibraryEntry,
  ComponentLibrarySection,
} from '@/features/componentLibrary/models/componentLibraryTypes'

export interface ComponentLibrarySectionRegistration {
  order?: number
  section: ComponentLibrarySection
}

export interface ComponentLibrarySectionGroupRegistration {
  order?: number
  sections: ComponentLibrarySection[]
}

export interface ComponentLibraryEntryRegistration {
  sectionId: string
  sectionTitle: string
  sectionOrder?: number
  entryOrder?: number
  entry: ComponentLibraryEntry
}

export type ComponentLibrarySectionModule =
  | ComponentLibrarySectionRegistration
  | ComponentLibrarySectionGroupRegistration

export function defineComponentLibrarySection(
  registration: ComponentLibrarySectionRegistration
): ComponentLibrarySectionRegistration {
  return registration
}

export function defineComponentLibrarySectionGroup(
  registration: ComponentLibrarySectionGroupRegistration
): ComponentLibrarySectionGroupRegistration {
  return registration
}

export function defineComponentLibraryEntry(
  registration: ComponentLibraryEntryRegistration
): ComponentLibraryEntryRegistration {
  return registration
}
