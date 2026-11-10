// 为人员创建普通工作会话，沿用会话组入口。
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

const NewGroupSelection = 'new-group'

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
  const [folderId, setFolderId] = useState(() =>
    folders.some((folder) => folder.id === activeFolderId && folder.archivedAt === null)
      ? activeFolderId
      : NewGroupSelection
  )
  const [failure, setFailure] = useState<Nullable<AppError>>(null)
  const start = (): void => {
    try {
      startPersonWork(person, folderId === NewGroupSelection ? undefined : folderId)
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
        <Label htmlFor={fieldId}>{t('workspace.groupsTitle')}</Label>
        <Select
          id={fieldId}
          value={folderId}
          onChange={setFolderId}
          options={[
            { value: NewGroupSelection, label: t('people.newGroup') },
            ...folders
              .filter((folder) => folder.archivedAt === null)
              .map((folder) => ({
                value: folder.id,
                label: folder.title || t('people.untitledGroup'),
              })),
          ]}
        />
        {failure && <p role="alert">{translateAppErrorMessage(locale, failure)}</p>}
      </Stack>
    </SettingsPanelDialog>
  )
}
