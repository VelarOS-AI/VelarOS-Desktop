import { type ReactElement, useState } from 'react'
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { useNavigate } from 'react-router-dom'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Log } from '@velaros-ai/velaros/core'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import {
  DesktopFeatureIds,
  visiblePersonCapabilities,
} from '@/features/features/featureAvailability'
import { featureCatalogStore } from '@/features/features/featureCatalogStore'
import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import { PersonAvatar } from '@/features/people/PersonAvatar'
import type { usePeople } from '@/features/people/usePeople'
import { useChatAppShell } from '@/hooks/chat/runtime/hooks/useChat'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

export default function ChatPersonPicker({
  people,
  onClose,
}: {
  people: ReturnType<typeof usePeople>
  onClose(): void
}): ReactElement {
  const { t, locale } = useI18n()
  const [query, setQuery] = useState('')
  const navigate = useNavigate()
  const message = useGlobalMessage()
  const { session, actions } = useChatAppShell()
  const catalog = useFeatureCatalog()
  const features = new Map(catalog.features.map((feature) => [feature.id, feature]))
  const instances = people.people ?? []
  const search = query.trim().toLocaleLowerCase(locale)
  const visiblePeople = instances.filter((person) =>
    [
      person.name,
      person.specialty,
      person.description,
      ...person.tags,
      ...visiblePersonCapabilities(person.configuration.capabilities, features),
    ]
      .join(' ')
      .toLocaleLowerCase(locale)
      .includes(search)
  )
  const choosePerson = (id: Nullable<string>): void => {
    if (!featureCatalogStore.isEnabled(DesktopFeatureIds.people)) return
    try {
      actions.setSessionPersonId(id, session.currentSessionId)
      onClose()
    } catch (error) {
      Log.tag('Workbench').caught('选择人员失败', error)
      message.error({
        title: t('workspace.operationFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    }
  }

  return (
    <>
      <Input
        size="sm"
        autoFocus
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t('workbench.searchPeople')}
        aria-label={t('workbench.searchPeople')}
      />
      <div className={styles.resourceList} role="group" aria-label={t('people.members')}>
        {visiblePeople.map((person) => (
          <button
            type="button"
            key={person.id}
            className={styles.resourceRow}
            aria-pressed={person.id === session.personId}
            onClick={() => choosePerson(person.id)}
          >
            <PersonAvatar seed={person.templateId} portrait={person.portrait} />
            <span className={styles.resourceText}>
              <strong>{person.name}</strong>
              <small>{person.specialty}</small>
            </span>
            {person.id === session.personId && <CheckIcon size={15} />}
          </button>
        ))}
        {people.loading && <p className={styles.resourceNote}>{t('common.loading')}</p>}
        {people.error && (
          <p className={styles.resourceNote} role="alert">
            {translateAppErrorMessage(locale, people.error)}
          </p>
        )}
        {!visiblePeople.length && !people.loading && !people.error && (
          <p className={styles.resourceNote}>
            {t(instances.length ? 'people.noMatchingMembers' : 'people.noMembers')}
          </p>
        )}
      </div>
      <div className={styles.pickerActions}>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            onClose()
            void navigate({
              pathname: '/teams',
              search: new URLSearchParams({
                view: 'library',
                bindTo: session.currentSessionId,
              }).toString(),
            })
          }}
        >
          <PlusIcon size={15} />
          {t('people.addMember')}
        </Button>
        {session.personId && (
          <Button size="sm" variant="ghost" onClick={() => choosePerson(null)}>
            {t('workbench.unbindPerson')}
          </Button>
        )}
      </div>
    </>
  )
}
