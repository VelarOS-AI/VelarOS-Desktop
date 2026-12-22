import { type ReactElement, useState } from 'react'

import { SearchField } from '@velaros-ai/ui/primitives/forms/SearchField'

import { useI18n } from '@/i18n/core/I18nContext'
import styles from '@/styles/features/people/PeopleSurface.module.css'

export function ProfileSkills({
  summaries,
  expanded = false,
}: {
  summaries: readonly string[]
  expanded?: boolean
}): ReactElement {
  const { t, locale } = useI18n()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLocaleLowerCase(locale)
  const matches = summaries.filter((item) => item.toLocaleLowerCase(locale).includes(needle))
  return (
    <details className={styles.skills} open={expanded}>
      <summary>{t('people.profileSkills', { count: matches.length })}</summary>
      {summaries.length > 5 && (
        <SearchField
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('people.template.skillSearch')}
          aria-label={t('people.template.skillSearch')}
        />
      )}
      {!!matches.length && (
        <ul>
          {matches.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      )}
    </details>
  )
}
