import type {
  ComponentLibraryEntry,
  ComponentLibrarySection,
} from '../models/componentLibraryTypes'

import type { ComponentLibraryListEntry } from './componentLibraryPageTypes'

export function getEntrySearchText(entry: ComponentLibraryEntry, sectionTitle: string): string {
  return [
    sectionTitle,
    entry.name,
    entry.layer,
    entry.status,
    entry.domain,
    entry.source,
    entry.origin ?? '',
    entry.documentation ?? '',
    entry.exampleMode ?? '',
    entry.usage,
    entry.avoid,
    ...(entry.apiComponents ?? []),
    ...(entry.recommendations ?? []).flatMap((recommendation) => [
      recommendation.title,
      recommendation.description,
      recommendation.code,
    ]),
    ...(entry.api ?? []).flatMap((row) => [
      row.name,
      row.description,
      row.type,
      row.defaultValue ?? '',
      row.recommended ?? '',
    ]),
    ...entry.examples.map((example) => example.label),
    ...(entry.generalExamples ?? []).map((example) => example.label),
  ]
    .join(' ')
    .toLowerCase()
}

export function getVisibleSections({
  normalizedQuery,
  sections,
}: {
  normalizedQuery: string
  sections: ComponentLibrarySection[]
}): ComponentLibrarySection[] {
  return sections
    .map((section) => ({
      ...section,
      entries: section.entries.filter((entry) => {
        if (!normalizedQuery) {
          return true
        }

        return getEntrySearchText(entry, section.title).includes(normalizedQuery)
      }),
    }))
    .filter((section) => section.entries.length > 0)
}

export function flattenSections(sections: ComponentLibrarySection[]): ComponentLibraryListEntry[] {
  return sections.flatMap((section) => section.entries.map((entry) => ({ section, entry })))
}
