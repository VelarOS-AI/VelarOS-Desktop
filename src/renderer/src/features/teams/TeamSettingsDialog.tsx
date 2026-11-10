// 团队设置集中维护规范和归档，成功提交后关闭。
import { type ReactElement, useState } from 'react'
import type { Team } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import type { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { TeamOperationError } from './TeamOperationError'

export function TeamSettingsDialog({
  team,
  busy,
  failure,
  run,
  onClose,
}: {
  team: Team
  busy: boolean
  failure: Nullable<AppError>
  run(operation: () => Promise<Team>): Promise<Nullable<Team>>
  onClose(): void
}): ReactElement {
  const { t } = useI18n()
  const [rules, setRules] = useState(team.rules)
  const archive = async (): Promise<void> => {
    if (
      await run(async () =>
        Result.unwrap(
          await rendererIpc.teams.archive({
            teamId: team.id,
            expectedRevision: team.revision,
            archived: team.archivedAt === null,
          })
        )
      )
    )
      onClose()
  }
  const save = async (): Promise<void> => {
    if (
      await run(async () =>
        Result.unwrap(
          await rendererIpc.teams.updateRules({
            teamId: team.id,
            expectedRevision: team.revision,
            rules,
          })
        )
      )
    )
      onClose()
  }
  return (
    <SettingsPanelDialog
      open
      title={t('common.settings')}
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={() => void archive()}>
            {t(team.archivedAt === null ? 'teams.archive' : 'teams.restore')}
          </Button>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={busy || team.archivedAt !== null} onClick={() => void save()}>
            {t('teams.saveRules')}
          </Button>
        </>
      }
    >
      <TeamOperationError error={failure} />
      <Label htmlFor="team-rules">{t('teams.rules')}</Label>
      <Textarea
        id="team-rules"
        value={rules}
        disabled={busy || team.archivedAt !== null}
        onChange={(event) => setRules(event.target.value)}
        rows={10}
      />
    </SettingsPanelDialog>
  )
}
