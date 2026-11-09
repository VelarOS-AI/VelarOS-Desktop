// 为已有人员建立独立执行会话，团队仅引用人员，不复制身份或记忆。
import { type ReactElement, useId, useState } from 'react'
import type { Person } from '@velaros/ipc'
import { useNavigate } from 'react-router-dom'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import { startPersonWork } from './personWork'

const NewTeamSelection = 'new-team'

interface PersonWorkDialogProps {
  person: Person
  onClose(): void
}

export function PersonWorkDialog({ person, onClose }: PersonWorkDialogProps): ReactElement {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const fieldId = useId()
  const folders = useChatStore((state) => state.chat.folders)
  const activeFolderId = useChatStore((state) => state.chat.activeFolderId)
  const hydrated = useChatStore((state) => state.diskSessionHydrated)
  const [teamId, setTeamId] = useState(() =>
    folders.some((folder) => folder.id === activeFolderId && folder.archivedAt === null)
      ? activeFolderId
      : NewTeamSelection
  )
  const [failure, setFailure] = useState<Nullable<AppError>>(null)
  const start = (): void => {
    try {
      startPersonWork(person, teamId === NewTeamSelection ? undefined : teamId)
      onClose()
      void navigate('/chat')
    } catch (error) {
      Log.tag('People').caught('Failed to start person work', error)
      setFailure(AppError.from(error, 'VALIDATION'))
    }
  }

  return (
    <SettingsPanelDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('people.startWorkTitle', { name: person.name })}
      description={t('people.startWorkDescription')}
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!hydrated} onClick={start}>
            {t('people.startWork')}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <Label htmlFor={fieldId}>{t('people.team')}</Label>
        <Select
          id={fieldId}
          value={teamId}
          onChange={setTeamId}
          options={[
            { value: NewTeamSelection, label: t('people.newTeam') },
            ...folders
              .filter((folder) => folder.archivedAt === null)
              .map((folder) => ({
                value: folder.id,
                label: folder.title || t('people.untitledTeam'),
              })),
          ]}
        />
        {failure && <p role="alert">{translateAppErrorMessage(locale, failure)}</p>}
      </Stack>
    </SettingsPanelDialog>
  )
}
