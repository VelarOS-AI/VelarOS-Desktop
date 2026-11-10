// 团队规范编辑持有本地草稿，成功提交修订后关闭。
import { type ReactElement, useState } from 'react'
import type { Team } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import type { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { TeamOperationError } from './TeamOperationError'

export function TeamRulesDialog({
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
      title={t('teams.rules')}
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
      footer={
        <>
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
      <Textarea
        aria-label={t('teams.rules')}
        value={rules}
        disabled={busy || team.archivedAt !== null}
        onChange={(event) => setRules(event.target.value)}
        rows={10}
      />
    </SettingsPanelDialog>
  )
}
