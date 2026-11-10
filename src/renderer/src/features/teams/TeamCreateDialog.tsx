// 团队创建只选择已有人员与工作资源；人员及模板创建统一归人才库。
import { type ReactElement, useEffect, useRef, useState } from 'react'
import type { Person, Team, WorkbenchBinding } from '@velaros/ipc'
import { useNavigate } from 'react-router-dom'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import type { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { TeamOperationError } from './TeamOperationError'

interface TeamCreateDialogProps {
  people: readonly Person[]
  busy: boolean
  failure: Nullable<AppError>
  onCreate(operation: () => Promise<Team>): Promise<Nullable<Team>>
  onCreated(team: Team): void
  onClose(): void
}

export function TeamCreateDialog({
  people,
  busy,
  failure,
  onCreate,
  onCreated,
  onClose,
}: TeamCreateDialogProps): ReactElement {
  const { t } = useI18n()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [leader, setLeader] = useState('')
  const [directory, setDirectory] = useState('')
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const create = async (): Promise<void> => {
    const team = await onCreate(async () => {
      const binding: WorkbenchBinding = {
        space: directory.trim() ? WorkspaceSpaceKind.Project : WorkspaceSpaceKind.System,
        workspaceRoot: directory.trim() || null,
        browserSiteUrl: null,
      }
      return Result.unwrap(
        await rendererIpc.teams.create({
          expectedRevision: 0,
          name: name.trim(),
          leaderPersonId: leader,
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
          <Button disabled={busy || !name.trim() || !leader} onClick={() => void create()}>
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
        {people.length > 0 ? (
          <Label htmlFor="team-create-leader">{t('teams.leader')}</Label>
        ) : (
          <p>{t('people.emptyTitle')}</p>
        )}
        <Inline gap="sm" wrap="wrap">
          {people.length > 0 && (
            <Select
              id="team-create-leader"
              value={leader}
              disabled={busy}
              placeholder={t('teams.selectLeader')}
              onChange={setLeader}
              options={people.map((person) => ({ value: person.id, label: person.name }))}
            />
          )}
          <Button variant="ghost" disabled={busy} onClick={() => void navigate('/people')}>
            {t('people.title')}
          </Button>
        </Inline>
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
