// 人员列表、内部模板创建与身份快照详情复用现有共享展示组件。
import { type ReactElement, useState } from 'react'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import type { Person } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Title } from '@velaros-ai/ui/primitives/display/Title'
import { DescriptionItem, DescriptionList } from '@velaros-ai/ui/primitives/layout/DescriptionList'
import { Grid } from '@velaros-ai/ui/primitives/layout/Grid'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { ActionCard } from '@velaros-ai/ui/product/layout/ActionCard'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'

import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import { PersonTemplateMessages, PersonToolMessages } from './peoplePresentation'
import { PersonCreateDialog } from './PersonCreateDialog'
import { PersonWorkDialog } from './PersonWorkDialog'
import { usePeople } from './usePeople'

import styles from '@/styles/pages/PeoplePage.module.css'

const cx = StyleUtils.bindCx(styles)

interface PeopleSurfaceProps {
  onOpenWork(folderId: string, sessionId: string): void
}

export function PeopleSurface({ onOpenWork }: PeopleSurfaceProps): ReactElement {
  const { t, locale } = useI18n()
  const model = usePeople()
  const [creating, setCreating] = useState(false)
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const [workPerson, setWorkPerson] = useState<Nullable<Person>>(null)
  const people = model.catalog?.people ?? []
  const selected = people.find((person) => person.id === selectedId) ?? people[0]
  const currentWorkPerson = people.find((person) => person.id === workPerson?.id)
  const templates = model.catalog?.templates ?? []

  return (
    <main className={cx('root')}>
      <div className={cx('scrollArea')}>
        <div className={cx('content')}>
          <header className={cx('header')}>
            <Stack gap="xs">
              <Title level={2}>{t('people.title')}</Title>
              <p className={cx('description')}>{t('people.description')}</p>
            </Stack>
            <Button disabled={!templates.length || model.loading} onClick={() => setCreating(true)}>
              {t('people.create')}
            </Button>
          </header>
          {model.error && (
            <ActionCard
              tone="error"
              title={t('people.operationFailed')}
              description={translateAppErrorMessage(locale, model.error)}
              actions={
                <Button variant="outline" size="sm" onClick={() => void model.refresh()}>
                  {t('common.refresh')}
                </Button>
              }
            />
          )}
          {model.loading && !model.catalog ? (
            <Spin spinning />
          ) : (
            <>
              {!people.length && !model.error && (
                <SettingsCard>
                  <SettingsRow
                    title={t('people.emptyTitle')}
                    description={t('people.emptyDescription')}
                  />
                </SettingsCard>
              )}
              <Grid minChildWidth="min(100%, 18rem)">
                {people.map((person) => (
                  <ActionCard
                    key={person.id}
                    layout="stack"
                    tone={selected?.id === person.id ? 'info' : 'neutral'}
                    icon={<UsersThreeIcon size={20} />}
                    title={person.name}
                    description={t(PersonTemplateMessages[person.templateId].description)}
                    actions={
                      <Button
                        variant="outline"
                        size="sm"
                        aria-pressed={selected?.id === person.id}
                        onClick={() => setSelectedId(person.id)}
                      >
                        {t('people.viewDetails')}
                      </Button>
                    }
                  >
                    <Tag variant="secondary">
                      {t(PersonTemplateMessages[person.templateId].title)}
                    </Tag>
                  </ActionCard>
                ))}
              </Grid>
              {selected && (
                <PersonDetails
                  person={selected}
                  onStartWork={() => setWorkPerson(selected)}
                  onOpenWork={onOpenWork}
                />
              )}
            </>
          )}
        </div>
      </div>
      {creating && templates.length > 0 && (
        <PersonCreateDialog
          templates={templates}
          creating={model.creating}
          onCreate={model.create}
          onClose={() => setCreating(false)}
          onCreated={(person) => {
            setSelectedId(person.id)
            setCreating(false)
          }}
        />
      )}
      {currentWorkPerson && (
        <PersonWorkDialog person={currentWorkPerson} onClose={() => setWorkPerson(null)} />
      )}
    </main>
  )
}

function PersonDetails({
  person,
  onStartWork,
  onOpenWork,
}: {
  person: Person
  onStartWork(): void
  onOpenWork: PeopleSurfaceProps['onOpenWork']
}): ReactElement {
  const { t, locale } = useI18n()
  const configuration = person.configuration
  return (
    <SettingsSection
      title={person.name}
      description={t('people.readOnlyDescription')}
      titleAddon={<Button onClick={onStartWork}>{t('people.startWork')}</Button>}
    >
      <SettingsCard>
        <DescriptionList columns={2}>
          <DescriptionItem label={t('people.template')}>
            {t(PersonTemplateMessages[person.templateId].title)}
          </DescriptionItem>
          <DescriptionItem label={t('people.createdAt')}>
            {new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(person.createdAt)}
          </DescriptionItem>
          <DescriptionItem label={t('people.responseStyle')}>
            {t(
              configuration.preferences.responseStyle === 'concise'
                ? 'people.concise'
                : 'people.detailed'
            )}
          </DescriptionItem>
          <DescriptionItem label={t('people.memory')}>
            {t('people.memoryDescription')}
          </DescriptionItem>
          <DescriptionItem label={t('people.instructions')} spanFull>
            <p className={cx('instructions')}>{configuration.instructions}</p>
          </DescriptionItem>
          <DescriptionItem label={t('people.toolsTitle')} spanFull>
            <Inline wrap="wrap" gap="xs">
              {configuration.tools.map((tool) => (
                <Tag key={tool} variant="outline">
                  {t(PersonToolMessages[tool] ?? 'people.tools.other')}
                </Tag>
              ))}
            </Inline>
          </DescriptionItem>
          <DescriptionItem label={t('people.capabilities')} spanFull>
            {t('people.capabilitiesDescription', { count: configuration.capabilities.length })}
          </DescriptionItem>
        </DescriptionList>
      </SettingsCard>
      <PersonWorkRecords personId={person.id} onOpenWork={onOpenWork} />
    </SettingsSection>
  )
}

function PersonWorkRecords({
  personId,
  onOpenWork,
}: {
  personId: string
  onOpenWork: PeopleSurfaceProps['onOpenWork']
}): ReactElement {
  const { t } = useI18n()
  const sessions = useChatStore((state) => state.chat.sessions)
  const folders = useChatStore((state) => state.chat.folders)
  const work = sessions
    .filter((session) => {
      const team = folders.find((folder) => folder.id === session.folderId)
      return (
        session.personId === personId &&
        team?.archivedAt === null &&
        team.memberSessionIds.includes(session.id) &&
        !team.archivedMembers.some((entry) => entry.memberSessionId === session.id)
      )
    })
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, 20)
  return (
    <SettingsSection title={t('people.workRecords')}>
      <SettingsCard>
        {!work.length && <SettingsRow title={t('people.noWork')} />}
        {work.map((session) => (
          <SettingsRow
            key={session.id}
            title={session.title}
            description={
              folders.find((folder) => folder.id === session.folderId)!.title ||
              t('people.untitledTeam')
            }
            action={
              <Tag variant={session.isStreaming ? 'info' : 'secondary'}>
                {t(session.isStreaming ? 'people.running' : 'people.idle')}
              </Tag>
            }
          >
            <Button
              size="sm"
              variant="outline"
              onClick={() => onOpenWork(session.folderId, session.id)}
            >
              {t('people.openWork')}
            </Button>
          </SettingsRow>
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}
