// 人员列表、只读详情与通用模板共用目录数据，弹层仅保存当前操作及目标 ID。
import { type ReactElement, useEffect, useState } from 'react'
import type { Person, PersonTemplate } from '@velaros/ipc'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from 'zustand'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Title } from '@velaros-ai/ui/primitives/display/Title'
import { DescriptionItem, DescriptionList } from '@velaros-ai/ui/primitives/layout/DescriptionList'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { Tabs, TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'
import { ActionCard } from '@velaros-ai/ui/product/layout/ActionCard'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'

import { teamCatalogStore } from '@/features/teams/teamCatalogStore'
import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import { PersonToolMessages } from './peoplePresentation'
import { PersonCloneDialog } from './PersonCloneDialog'
import { PersonCreateDialog } from './PersonCreateDialog'
import { PersonTemplateDialog } from './PersonTemplateDialog'
import { PersonTemplatesPanel } from './PersonTemplatesPanel'
import { PersonWorkDialog } from './PersonWorkDialog'
import { usePeople } from './usePeople'

import styles from '@/styles/pages/PeoplePage.module.css'

const cx = StyleUtils.bindCx(styles)

type PeopleDialog =
  | { kind: 'create' }
  | { kind: 'template'; templateId: Nullable<string> }
  | { kind: 'work' | 'clone'; personId: string }

interface PeopleSurfaceProps {
  onOpenWork(folderId: string, sessionId: string): void
}

export function PeopleSurface({ onOpenWork }: PeopleSurfaceProps): ReactElement {
  const { t, locale } = useI18n()
  const { state: account } = useCloudAccount()
  const model = usePeople(account.status === 'ready')
  const [search, setSearch] = useSearchParams()
  const tab = search.get('view') === 'templates' ? 'templates' : 'people'
  const [dialog, setDialog] = useState<Nullable<PeopleDialog>>(null)
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const people = model.catalog?.people ?? []
  const templates = model.catalog?.templates ?? []
  const selected = people.find((person) => person.id === selectedId) ?? people[0]
  const dialogPerson =
    dialog?.kind === 'work' || dialog?.kind === 'clone'
      ? people.find((person) => person.id === dialog.personId)
      : undefined
  const editingTemplate =
    dialog?.kind === 'template' && dialog.templateId
      ? templates.find((template) => template.id === dialog.templateId)
      : null

  useEffect(() => {
    if (!model.catalog) setDialog(null)
  }, [model.catalog])

  const closeDialog = (): void => {
    setDialog(null)
  }
  const createdPerson = (person: Person): void => {
    setSelectedId(person.id)
    setDialog(null)
  }
  const createsTemplate = tab === 'templates' || !templates.length

  return (
    <main className={cx('root')}>
      <header className={cx('header')}>
        <Title level={2}>{t('people.title')}</Title>
        <Button
          disabled={!model.catalog || model.loading}
          onClick={() =>
            setDialog(createsTemplate ? { kind: 'template', templateId: null } : { kind: 'create' })
          }
        >
          {t(createsTemplate ? 'people.createTemplate' : 'people.create')}
        </Button>
      </header>
      <Tabs
        value={tab}
        onValueChange={(view) => {
          const next = new URLSearchParams(search)
          next.set('view', view)
          setSearch(next)
        }}
        className={cx('tabs')}
      >
        <TabsList>
          <TabsTrigger value="people">{t('people.tabs.people')}</TabsTrigger>
          <TabsTrigger value="templates">{t('people.tabs.templates')}</TabsTrigger>
        </TabsList>
      </Tabs>
      {model.error && !dialog && (
        <div className={cx('notice')}>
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
        </div>
      )}
      {model.loading && !model.catalog ? (
        <Spin spinning />
      ) : tab === 'templates' ? (
        <div className={cx('scrollArea')}>
          <PersonTemplatesPanel
            templates={templates}
            onEdit={(template) => setDialog({ kind: 'template', templateId: template.id })}
          />
        </div>
      ) : people.length ? (
        <div className={cx('peopleLayout')}>
          <aside className={cx('personList')} aria-label={t('people.tabs.people')}>
            {people.map((person) => {
              const template = templates.find((entry) => entry.id === person.templateId)
              return (
                <Button
                  key={person.id}
                  className={cx('personRow')}
                  variant={selected?.id === person.id ? 'secondary' : 'ghost'}
                  aria-pressed={selected?.id === person.id}
                  onClick={() => setSelectedId(person.id)}
                >
                  <span className={cx('personLabel')}>
                    <span>{person.name}</span>
                    {template && <span className={cx('metadata')}>{template.name}</span>}
                  </span>
                </Button>
              )
            })}
          </aside>
          <div className={cx('detailArea')}>
            {selected && (
              <PersonDetails
                person={selected}
                template={templates.find((template) => template.id === selected.templateId)}
                onStartWork={() => setDialog({ kind: 'work', personId: selected.id })}
                onClone={() => setDialog({ kind: 'clone', personId: selected.id })}
                onOpenWork={onOpenWork}
              />
            )}
          </div>
        </div>
      ) : (
        <div className={cx('empty')}>{t('people.emptyTitle')}</div>
      )}
      {dialog?.kind === 'create' && templates.length > 0 && (
        <PersonCreateDialog
          templates={templates}
          creating={model.creating}
          error={model.error}
          onCreate={model.create}
          onClose={closeDialog}
          onCreated={createdPerson}
        />
      )}
      {dialog?.kind === 'work' && dialogPerson && (
        <PersonWorkDialog person={dialogPerson} onClose={closeDialog} />
      )}
      {dialog?.kind === 'template' &&
        model.catalog &&
        (dialog.templateId === null || editingTemplate) && (
          <PersonTemplateDialog
            template={editingTemplate ?? null}
            saving={model.creating}
            error={model.error}
            onSave={model.saveTemplate}
            onClose={closeDialog}
          />
        )}
      {dialog?.kind === 'clone' && dialogPerson && (
        <PersonCloneDialog
          person={dialogPerson}
          creating={model.creating}
          error={model.error}
          onClone={model.clone}
          onClose={closeDialog}
          onCreated={createdPerson}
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
  const toolNames = [
    ...new Set(
      configuration.tools.map((tool) =>
        PersonToolMessages[tool] ? t(PersonToolMessages[tool]!) : tool
      )
    ),
  ]
  return (
    <div className={cx('detailContent')}>
      <header className={cx('detailHeader')}>
        <Title level={3}>{person.name}</Title>
        <Inline gap="sm">
          <Button variant="outline" onClick={onClone}>
            {t('people.copyConfiguration')}
          </Button>
          <Button onClick={onStartWork}>{t('people.startWork')}</Button>
        </Inline>
      </header>
      <SettingsCard>
        <DescriptionList columns={2}>
          <DescriptionItem label={t('people.template')}>
            {template?.name ?? t('people.templateUnavailable')}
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
          <DescriptionItem label={t('people.capabilities')}>
            {configuration.capabilities.length}
          </DescriptionItem>
          <DescriptionItem label={t('people.instructions')} spanFull>
            <p className={cx('instructions')}>{configuration.instructions}</p>
          </DescriptionItem>
          {toolNames.length > 0 && (
            <DescriptionItem label={t('people.toolsTitle')} spanFull>
              <Inline wrap="wrap" gap="xs">
                {toolNames.map((name) => (
                  <Tag key={name} variant="outline">
                    {name}
                  </Tag>
                ))}
              </Inline>
            </DescriptionItem>
          )}
        </DescriptionList>
      </SettingsCard>
      <PersonWorkRecords personId={person.id} onOpenWork={onOpenWork} />
    </div>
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
  const records = [
    ...sessions.flatMap((session) => {
      const folder = folders.find((entry) => entry.id === session.folderId)
      if (
        session.personId !== personId ||
        !folder ||
        folder.archivedAt !== null ||
        !folder.memberSessionIds.includes(session.id) ||
        folder.archivedMembers.some((entry) => entry.memberSessionId === session.id)
      )
        return []
      return [
        {
          id: session.id,
          title: session.title,
          context: folder.title || t('people.untitledGroup'),
          time: session.updatedAt,
          running: session.isStreaming,
          open: () => onOpenWork(folder.id, session.id),
        },
      ]
    }),
    ...(catalog?.teams.flatMap((team) =>
      team.sessions
        .filter((descriptor) => descriptor.personId === personId)
        .map((descriptor) => ({
          id: descriptor.id,
          title: descriptor.taskId
            ? team.tasks.find((task) => task.id === descriptor.taskId)!.title
            : team.name,
          context: team.name,
          time: descriptor.createdAt,
          running: sessions.find((session) => session.id === descriptor.id)?.isStreaming ?? false,
          open: () => {
            void navigate(
              `/teams?${new URLSearchParams({ team: team.id, view: 'work', session: descriptor.id })}`
            )
          },
        }))
    ) ?? []),
  ]
    .sort((left, right) => right.time - left.time)
    .slice(0, 20)
  return (
    <SettingsSection title={t('people.workRecords')}>
      <SettingsCard>
        {!records.length && <SettingsRow title={t('people.noWork')} />}
        {records.map((record) => (
          <SettingsRow
            key={record.id}
            title={record.title}
            description={record.context}
            action={
              <Tag variant={record.running ? 'info' : 'secondary'}>
                {t(record.running ? 'people.running' : 'people.idle')}
              </Tag>
            }
          >
            <Button size="sm" variant="outline" onClick={record.open}>
              {t('people.openWork')}
            </Button>
          </SettingsRow>
        ))}
      </SettingsCard>
    </SettingsSection>
  )
}
