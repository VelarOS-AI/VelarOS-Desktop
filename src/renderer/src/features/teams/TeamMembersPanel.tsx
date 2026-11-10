// 团队成员只维护人员引用和职责，人员创建与配置统一留在 People。
import { type ReactElement, useState } from 'react'
import type { Person, Team } from '@velaros/ipc'
import { useNavigate } from 'react-router-dom'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import type { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { TeamOperationError } from './TeamOperationError'

import styles from '@/styles/features/teams/TeamsSurface.module.css'

const cx = StyleUtils.bindCx(styles)

interface TeamMembersPanelProps {
  team: Team
  people: readonly Person[]
  busy: boolean
  failure: Nullable<AppError>
  run(operation: () => Promise<Team>): Promise<Nullable<Team>>
}

export function TeamMembersPanel({
  team,
  people,
  busy,
  failure,
  run,
}: TeamMembersPanelProps): ReactElement {
  const { t } = useI18n()
  const navigate = useNavigate()
  const [adding, setAdding] = useState(false)
  const available = people.filter(
    (person) => !team.members.some((member) => member.personId === person.id)
  )
  return (
    <div className={cx('scrollArea')}>
      <div className={cx('content')}>
        <div className={cx('panelActions')}>
          <Button
            disabled={busy || team.archivedAt !== null}
            onClick={() => (available.length ? setAdding(true) : void navigate('/people'))}
          >
            {t(available.length ? 'teams.addMember' : 'people.title')}
          </Button>
        </div>
        {!adding && <TeamOperationError error={failure} />}
        <ul className={cx('memberList')}>
          {team.members.map((member) => (
            <li key={member.personId} className={cx('memberRow')}>
              <div className={cx('rowIdentity')}>
                <strong>
                  {people.find((person) => person.id === member.personId)?.name ??
                    t('teams.unknownPerson')}
                </strong>
                {member.responsibility && (
                  <span className={cx('secondary')}>{member.responsibility}</span>
                )}
              </div>
              {member.personId === team.leaderPersonId ? (
                <Tag variant="secondary">{t('teams.leader')}</Tag>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy || team.archivedAt !== null}
                  onClick={() =>
                    void run(async () =>
                      Result.unwrap(
                        await rendererIpc.teams.removeMember({
                          teamId: team.id,
                          expectedRevision: team.revision,
                          personId: member.personId,
                        })
                      )
                    )
                  }
                >
                  {t('teams.removeMember')}
                </Button>
              )}
            </li>
          ))}
        </ul>
        {adding && (
          <TeamMemberAddDialog
            team={team}
            people={available}
            busy={busy}
            failure={failure}
            run={run}
            onClose={() => setAdding(false)}
          />
        )}
      </div>
    </div>
  )
}

function TeamMemberAddDialog({
  team,
  people,
  busy,
  failure,
  run,
  onClose,
}: TeamMembersPanelProps & { onClose(): void }): ReactElement {
  const { t } = useI18n()
  const [personId, setPersonId] = useState(people[0]?.id ?? '')
  const [responsibility, setResponsibility] = useState('')
  const add = async (): Promise<void> => {
    if (
      await run(async () =>
        Result.unwrap(
          await rendererIpc.teams.addMember({
            teamId: team.id,
            expectedRevision: team.revision,
            personId,
            responsibility: responsibility.trim(),
          })
        )
      )
    )
      onClose()
  }
  return (
    <SettingsPanelDialog
      open
      title={t('teams.addMember')}
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={busy || !personId} onClick={() => void add()}>
            {t('teams.addMember')}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <TeamOperationError error={failure} />
        <Stack gap="xs">
          <Label htmlFor="team-member-person">{t('people.tabs.people')}</Label>
          <Select
            id="team-member-person"
            value={personId}
            onChange={setPersonId}
            disabled={busy}
            options={people.map((person) => ({ value: person.id, label: person.name }))}
          />
        </Stack>
        <Stack gap="xs">
          <Label htmlFor="team-member-responsibility">{t('teams.memberResponsibility')}</Label>
          <Input
            id="team-member-responsibility"
            value={responsibility}
            disabled={busy}
            onChange={(event) => setResponsibility(event.target.value)}
          />
        </Stack>
      </Stack>
    </SettingsPanelDialog>
  )
}
