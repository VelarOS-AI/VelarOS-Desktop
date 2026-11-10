// 文件与页面是本次工作的资源，不作为独立人员或工作区类型入口。
import { type ReactElement, useState } from 'react'
import { BrowserIcon } from '@phosphor-icons/react/dist/csr/Browser'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { useStore } from 'zustand'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { teamCatalogStore } from '@/features/teams/teamCatalogStore'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import { useExecutionResources } from './useExecutionResources'

export function ExecutionResourcesControl({
  sessionId,
}: {
  sessionId: string
}): Nullable<ReactElement> {
  const { t, locale } = useI18n()
  const resources = useExecutionResources(sessionId)
  const descriptor = useStore(
    teamCatalogStore,
    (state) =>
      state.catalog?.teams
        .flatMap((team) => team.sessions)
        .find((entry) => entry.id === sessionId) ?? null
  )
  const [browserOpen, setBrowserOpen] = useState(false)
  const [url, setUrl] = useState('')
  const session = resources.session
  if (!session || session.personId === undefined) return null
  const hasStarted = session.messages.length > 0 || session.isStreaming
  const canChooseDirectory =
    !descriptor && session.folderId !== null && !session.rootPath && !hasStarted
  const open = async (): Promise<void> => {
    if (await resources.openBrowser(url.trim())) setBrowserOpen(false)
  }
  return (
    <Inline gap="xs">
      <Button
        size="sm"
        variant="ghost"
        disabled={resources.busy}
        title={
          descriptor
            ? (descriptor.binding.workspaceRoot ?? t('workspace.systemRoot'))
            : (session.rootPath ?? t('people.resources.directoryHint'))
        }
        onClick={() => {
          if (canChooseDirectory) void resources.chooseDirectory()
          else resources.showFiles()
        }}
      >
        <FolderOpenIcon size={16} />
        {t(canChooseDirectory ? 'people.resources.directory' : 'people.resources.files')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={resources.busy}
        onClick={() => setBrowserOpen(true)}
      >
        <BrowserIcon size={16} />
        {t('people.resources.browser')}
      </Button>
      {resources.error && !browserOpen && (
        <span role="alert">{translateAppErrorMessage(locale, resources.error)}</span>
      )}
      <SettingsPanelDialog
        open={browserOpen}
        onOpenChange={setBrowserOpen}
        title={t('people.resources.browser')}
        description={t('people.resources.browserHint')}
        footer={
          <>
            <Button
              variant="outline"
              disabled={resources.busy}
              onClick={() => setBrowserOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button disabled={resources.busy || !url.trim()} onClick={() => void open()}>
              {t('people.resources.open')}
            </Button>
          </>
        }
      >
        <Stack gap="sm">
          <Input
            aria-label={t('people.resources.url')}
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://"
          />
          {resources.error && (
            <p role="alert">{translateAppErrorMessage(locale, resources.error)}</p>
          )}
        </Stack>
      </SettingsPanelDialog>
    </Inline>
  )
}
