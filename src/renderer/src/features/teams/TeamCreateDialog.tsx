// 团队创建明确选择新建或复用 Leader，重试保留已创建人员。
import { type ReactElement, useEffect, useRef, useState } from 'react'
import type { Person, Team, WorkbenchBinding } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import type { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { teamCatalogStore } from './teamCatalogStore'
import { TeamOperationError } from './TeamOperationError'

interface TeamCreateDialogProps {
  people: readonly Person[]
  busy: boolean
  failure: Nullable<AppError>
  onCreate(operation: () => Promise<Team>): Promise<Nullable<Team>>
  onCreated(team: Team): void
  onClose(): void
}

const NewLeader = 'new-leader'

export function TeamCreateDialog({
  people,
  busy,
  failure,
  onCreate,
  onCreated,
  onClose,
}: TeamCreateDialogProps): ReactElement {
  const { t } = useI18n()
  const [name, setName] = useState('')
  const [leader, setLeader] = useState(NewLeader)
  const [directory, setDirectory] = useState('')
  const createdLeader = useRef<Nullable<{ epoch: number; id: string }>>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const create = async (): Promise<void> => {
    const epoch = teamCatalogStore.getState().epoch
    const team = await onCreate(async () => {
      let leaderPersonId = leader
      if (leader === NewLeader) {
        const previous = createdLeader.current
        if (previous?.epoch === epoch) leaderPersonId = previous.id
        else {
          const person = Result.unwrap(
            await rendererIpc.people.createPerson({
              name: `${name.trim()} ${t('teams.leader')}`,
              templateId: 'leader',
            })
          )
          if (teamCatalogStore.getState().epoch !== epoch)
            throw new RendererError('Team creation account changed')
          createdLeader.current = { epoch, id: person.id }
          leaderPersonId = person.id
        }
      }
      const binding: WorkbenchBinding = {
        space: directory.trim() ? WorkspaceSpaceKind.Project : WorkspaceSpaceKind.System,
        workspaceRoot: directory.trim() || null,
        browserSiteUrl: null,
      }
      return Result.unwrap(
        await rendererIpc.teams.create({
          expectedRevision: 0,
          name: name.trim(),
          leaderPersonId,
          binding,
        })
      )
    })
    if (team && mounted.current) onCreated(team)
  }
  return (
    <SettingsPanelDialog
      open
      title={t('teams.create')}
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
      footer={
        <>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={busy || !name.trim()} onClick={() => void create()}>
            {t('teams.create')}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <TeamOperationError error={failure} />
        <Label htmlFor="team-create-name">{t('teams.name')}</Label>
        <Input
          id="team-create-name"
          maxLength={60}
          value={name}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
        />
        <Label htmlFor="team-create-leader">{t('teams.leader')}</Label>
        <Select
          id="team-create-leader"
          value={leader}
          disabled={busy}
          onChange={setLeader}
          options={[
            { value: NewLeader, label: t('teams.newLeader') },
            ...people.map((person) => ({ value: person.id, label: person.name })),
          ]}
        />
        <Label htmlFor="team-create-directory">{t('teams.directoryOptional')}</Label>
        <Input
          id="team-create-directory"
          value={directory}
          disabled={busy}
          onChange={(event) => setDirectory(event.target.value)}
        />
      </Stack>
    </SettingsPanelDialog>
  )
}
