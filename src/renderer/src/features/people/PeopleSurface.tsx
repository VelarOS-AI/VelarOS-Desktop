// 人员与模板分开管理，人员详情只展示独立创建快照。
import { type ReactElement, useEffect, useState } from 'react'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import type { Person, PersonTemplate } from '@velaros/ipc'
import { useNavigate } from 'react-router-dom'
import { useStore } from 'zustand'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Title } from '@velaros-ai/ui/primitives/display/Title'
import { DescriptionItem, DescriptionList } from '@velaros-ai/ui/primitives/layout/DescriptionList'
import { Grid } from '@velaros-ai/ui/primitives/layout/Grid'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { Tabs, TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'
import { ActionCard } from '@velaros-ai/ui/product/layout/ActionCard'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'

import { teamCatalogStore } from '@/features/teams/teamCatalogStore'
import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import { PersonTemplateMessages, PersonToolMessages } from './peoplePresentation'
import { PersonCloneDialog } from './PersonCloneDialog'
import { PersonCreateDialog } from './PersonCreateDialog'
import { PersonTemplateDialog } from './PersonTemplateDialog'
import { PersonTemplatesPanel } from './PersonTemplatesPanel'
import { PersonWorkDialog } from './PersonWorkDialog'
import { usePeople } from './usePeople'

import styles from '@/styles/pages/PeoplePage.module.css'

const cx = StyleUtils.bindCx(styles)

interface PeopleSurfaceProps {
  onOpenWork(folderId: string, sessionId: string): void
}

export function PeopleSurface({ onOpenWork }: PeopleSurfaceProps): ReactElement {
  const { t, locale } = useI18n()
  const { state: account } = useCloudAccount()
  const model = usePeople(account.status === 'ready')
  const [creating, setCreating] = useState(false)
  const [tab, setTab] = useState('people')
  const [editingTemplate, setEditingTemplate] = useState<LooseOptional<PersonTemplate>>(undefined)
  const [clonePerson, setClonePerson] = useState<Nullable<Person>>(null)
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const [workPerson, setWorkPerson] = useState<Nullable<Person>>(null)
  const people = model.catalog?.people ?? []
  const selected = people.find((person) => person.id === selectedId) ?? people[0]
  const currentWorkPerson = people.find((person) => person.id === workPerson?.id)
  const currentClonePerson = people.find((person) => person.id === clonePerson?.id)
  const templates = model.catalog?.templates ?? []
  useEffect(() => {
    if (model.catalog) return
    setCreating(false)
    setEditingTemplate(undefined)
    setClonePerson(null)
    setWorkPerson(null)
  }, [model.catalog])

  return (
    <main className={cx('root')}>
      <div className={cx('scrollArea')}>
        <div className={cx('content')}>
          <header className={cx('header')}>
            <Stack gap="xs">
              <Title level={2}>{t('people.title')}</Title>
              <p className={cx('description')}>{t('people.description')}</p>
            </Stack>
            <Button
              disabled={!model.catalog || model.loading}
              onClick={() => (tab === 'templates' ? setEditingTemplate(null) : setCreating(true))}
            >
              {t(tab === 'templates' ? 'people.createTemplate' : 'people.create')}
            </Button>
          </header>
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="people">{t('people.tabs.people')}</TabsTrigger>
              <TabsTrigger value="templates">{t('people.tabs.templates')}</TabsTrigger>
            </TabsList>
          </Tabs>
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
          ) : tab === 'templates' ? (
            <PersonTemplatesPanel templates={templates} onEdit={setEditingTemplate} />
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
                    description={
                      PersonTemplateMessages[person.templateId]
                        ? t(PersonTemplateMessages[person.templateId]!.description)
                        : templates.find((template) => template.id === person.templateId)
                            ?.description
                    }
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
                      {PersonTemplateMessages[person.templateId]
                        ? t(PersonTemplateMessages[person.templateId]!.title)
                        : (templates.find((template) => template.id === person.templateId)?.name ??
                          person.templateId)}
                    </Tag>
                  </ActionCard>
                ))}
              </Grid>
              {selected && (
                <PersonDetails
                  person={selected}
                  template={templates.find((template) => template.id === selected.templateId)}
                  onStartWork={() => setWorkPerson(selected)}
                  onClone={() => setClonePerson(selected)}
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
      {editingTemplate !== undefined && model.catalog && (
        <PersonTemplateDialog
          template={editingTemplate}
          saving={model.creating}
          onSave={model.saveTemplate}
          onClose={() => setEditingTemplate(undefined)}
        />
      )}
      {currentClonePerson && (
        <PersonCloneDialog
          person={currentClonePerson}
          creating={model.creating}
          onClone={model.clone}
          onClose={() => setClonePerson(null)}
          onCreated={(person) => {
            setSelectedId(person.id)
            setClonePerson(null)
          }}
        />
      )}
    </main>
  )
}

function PersonDetails({
  person,
  template,
  onStartWork,
  onClone,
  onOpenWork,
}: {
  person: Person
  template?: PersonTemplate
  onStartWork(): void
  onClone(): void
  onOpenWork: PeopleSurfaceProps['onOpenWork']
}): ReactElement {
  const { t, locale } = useI18n()
  const configuration = person.configuration
  return (
    <SettingsSection
      title={person.name}
      description={t('people.readOnlyDescription')}
      titleAddon={
        <Inline gap="sm">
          <Button variant="outline" onClick={onClone}>
            {t('people.copyConfiguration')}
          </Button>
          <Button onClick={onStartWork}>{t('people.startWork')}</Button>
        </Inline>
      }
    >
      <SettingsCard>
        <DescriptionList columns={2}>
          <DescriptionItem label={t('people.template')}>
            {PersonTemplateMessages[person.templateId]
              ? t(PersonTemplateMessages[person.templateId]!.title)
              : (template?.name ?? person.templateId)}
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
  const navigate = useNavigate()
  const catalog = useStore(teamCatalogStore, (state) => state.catalog)
  const sessions = useChatStore((state) => state.chat.sessions)
  const folders = useChatStore((state) => state.chat.folders)
  const teamWork =
    catalog?.teams
      .flatMap((team) =>
        team.sessions
          .filter((descriptor) => descriptor.personId === personId)
          .map((descriptor) => ({ team, descriptor }))
      )
      .sort((left, right) => right.descriptor.createdAt - left.descriptor.createdAt)
      .slice(0, 20) ?? []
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
        {!work.length && !teamWork.length && <SettingsRow title={t('people.noWork')} />}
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
              onClick={() =>
                onOpenWork(folders.find((folder) => folder.id === session.folderId)!.id, session.id)
              }
            >
              {t('people.openWork')}
            </Button>
          </SettingsRow>
        ))}
        {teamWork.map(({ team, descriptor }) => (
          <SettingsRow
            key={descriptor.id}
            title={
              descriptor.taskId
                ? team.tasks.find((task) => task.id === descriptor.taskId)!.title
                : team.name
            }
            description={team.name}
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  void navigate(
                    `/teams?team=${encodeURIComponent(team.id)}&view=work&session=${encodeURIComponent(descriptor.id)}`
                  )
                }}
              >
                {t('people.openWork')}
              </Button>
            }
          />
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}
