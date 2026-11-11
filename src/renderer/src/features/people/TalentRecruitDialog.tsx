// 招募将一份简历实例化为团队成员，已创建身份在本次重试中复用。
import { type ReactElement, useLayoutEffect, useRef, useState } from 'react'
import type { Person, PersonTemplate } from '@velaros/ipc'
import { useNavigate } from 'react-router-dom'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { createAbortError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { teamCatalogStore } from '@/features/teams/teamCatalogStore'
import { TeamCreateDialog } from '@/features/teams/TeamCreateDialog'
import { TeamOperationError } from '@/features/teams/TeamOperationError'
import { useTeams } from '@/features/teams/useTeams'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

interface TalentRecruitDialogProps {
  template: PersonTemplate
  templates: readonly PersonTemplate[]
  initialTeamId: Nullable<string>
  onClose(): void
}

export function TalentRecruitDialog({
  template,
  templates,
  initialTeamId,
  onClose,
}: TalentRecruitDialogProps): ReactElement {
  const { t } = useI18n()
  const navigate = useNavigate()
  const model = useTeams()
  const teams = model.catalog?.teams.filter((team) => team.archivedAt === null) ?? []
  const [teamId, setTeamId] = useState(initialTeamId ?? '')
  const [creatingTeam, setCreatingTeam] = useState(false)
  const person = useRef<Nullable<{ epoch: number; value: Person }>>(null)
  const mounted = useRef(true)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const chosen = teams.find((team) => team.id === teamId) ?? teams[0]
  const recruit = async (): Promise<void> => {
    if (!chosen) return
    const epoch = model.epoch
    const result = await model.run(async () => {
      if (person.current?.epoch !== epoch) {
        const value = Result.unwrap(
          await rendererIpc.people.createPerson({ templateId: template.id, name: template.name })
        )
        if (!mounted.current || epoch !== teamCatalogStore.getState().epoch)
          throw createAbortError()
        person.current = { epoch, value }
      }
      return Result.unwrap(
        await rendererIpc.teams.addMember({
          teamId: chosen.id,
          expectedRevision: chosen.revision,
          personId: person.current!.value.id,
          responsibility: template.name,
        })
      )
    })
    if (result && mounted.current) {
      onClose()
      void navigate(`/teams?${new URLSearchParams({ team: result.id, view: 'members' })}`)
    }
  }
  if (model.catalog && (creatingTeam || !teams.length))
    return (
      <TeamCreateDialog
        key={model.epoch}
        templates={templates}
        initialTemplateId={template.id}
        busy={model.busy}
        failure={model.failure}
        onCreate={model.run}
        onClose={onClose}
        onCreated={(team) => {
          onClose()
          void navigate(`/teams?${new URLSearchParams({ team: team.id, view: 'work' })}`)
        }}
      />
    )
  return (
    <SettingsPanelDialog
      open
      title={t('people.recruitProfile', { name: template.name })}
      onOpenChange={(open) => {
        if (!open && !model.busy) {
          mounted.current = false
          onClose()
        }
      }}
      footer={
        <Button disabled={model.busy || !chosen} onClick={() => void recruit()}>
          {t('people.recruit')}
        </Button>
      }
    >
      {model.loading && !model.catalog ? (
        <Spin spinning />
      ) : (
        <Stack gap="md">
          <TeamOperationError error={model.failure ?? model.error} />
          <Label htmlFor="talent-recruit-team">{t('people.chooseTeam')}</Label>
          <Select
            id="talent-recruit-team"
            value={chosen?.id ?? ''}
            onChange={setTeamId}
            disabled={model.busy}
            options={teams.map((team) => ({ value: team.id, label: team.name }))}
          />
          <Button variant="ghost" disabled={model.busy} onClick={() => setCreatingTeam(true)}>
            {t('teams.create')}
          </Button>
        </Stack>
      )}
    </SettingsPanelDialog>
  )
}
