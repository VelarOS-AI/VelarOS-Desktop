// 成员列表持有人员引用和团队职责，不复制人员身份或个人记忆。
import { type ReactElement, useState } from 'react'
import type { Person, Team } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Tag } from '@velaros-ai/ui/primitives/display/Tag'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { TeamOperationError } from './TeamOperationError'

import styles from '@/styles/features/teams/TeamsSurface.module.css'

const cx = StyleUtils.bindCx(styles)

export function TeamMembersPanel({
  team,
  people,
  busy,
  failure,
  run,
}: {
  team: Team
  people: readonly Person[]
  busy: boolean
  failure: Nullable<AppError>
  run(operation: () => Promise<Team>): Promise<Nullable<Team>>
}): ReactElement {
  const { t } = useI18n()
  const [adding, setAdding] = useState(false)
  const [personId, setPersonId] = useState('')
  const [responsibility, setResponsibility] = useState('')
  const available = people.filter(
    (person) => !team.members.some((member) => member.personId === person.id)
  )
  const selectedPersonId = available.some((person) => person.id === personId)
    ? personId
    : (available[0]?.id ?? '')
  const add = async (): Promise<void> => {
    if (
      await run(async () =>
        Result.unwrap(
          await rendererIpc.teams.addMember({
            teamId: team.id,
            expectedRevision: team.revision,
            personId: selectedPersonId,
            responsibility: responsibility.trim(),
          })
        )
      )
    )
      setAdding(false)
  }
  return (
    <div className={cx('scrollArea')}>
      <div className={cx('content')}>
        <SettingsSection
          title={t('teams.members')}
          titleAddon={
            <Button
              disabled={busy || !available.length || team.archivedAt !== null}
              onClick={() => setAdding(true)}
            >
              {t('teams.addMember')}
            </Button>
          }
        >
          <SettingsCard>
            {team.members.map((member) => (
              <SettingsRow
                key={member.personId}
                title={
                  people.find((person) => person.id === member.personId)?.name ??
                  t('teams.unknownPerson')
                }
                description={member.responsibility}
                action={
                  member.personId === team.leaderPersonId ? (
                    <Tag variant="secondary">{t('teams.leader')}</Tag>
                  ) : (
                    <Button
                      variant="outline"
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
                  )
                }
              />
            ))}
          </SettingsCard>
        </SettingsSection>
        {adding && (
          <SettingsPanelDialog
            open
            title={t('teams.addMember')}
            onOpenChange={(open) => {
              if (!open && !busy) setAdding(false)
            }}
            footer={
              <>
                <Button variant="outline" disabled={busy} onClick={() => setAdding(false)}>
                  {t('common.cancel')}
                </Button>
                <Button
                  disabled={busy || !selectedPersonId || !responsibility.trim()}
                  onClick={() => void add()}
                >
                  {t('teams.addMember')}
                </Button>
              </>
            }
          >
            <Stack gap="md">
              <TeamOperationError error={failure} />
              <Label htmlFor="team-member-person">{t('teams.members')}</Label>
              <Select
                id="team-member-person"
                value={selectedPersonId}
                onChange={setPersonId}
                disabled={busy}
                options={available.map((person) => ({ value: person.id, label: person.name }))}
              />
              <Label htmlFor="team-member-responsibility">{t('teams.memberResponsibility')}</Label>
              <Input
                id="team-member-responsibility"
                value={responsibility}
                disabled={busy}
                onChange={(event) => setResponsibility(event.target.value)}
              />
            </Stack>
          </SettingsPanelDialog>
        )}
      </div>
    </div>
  )
}
