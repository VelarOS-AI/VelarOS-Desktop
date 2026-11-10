// 三种普通工作区与可选 People 入口共存，资源类别由统一空间注册表提供。
import { type ReactElement, useId, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import {
  type SpaceDescriptor,
  spaceRegistry,
} from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { getWorkspaceSpaceDescriptor } from '@/components/business/workspace/workspaceSpaceDescriptors'
import { WorkspaceSpaceIcon } from '@/components/business/workspace/WorkspaceSpaceIcon'
import { useChatStore } from '@/hooks/chat/runtime/models/chatStore'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import { useWorkspaceCreation } from './useWorkspaceCreation'

import styles from '@/styles/features/workspace/WorkspaceLauncher.module.css'

const cx = StyleUtils.bindCx(styles)

function WorkspaceLauncher({
  folderId,
  onCreated,
}: {
  folderId?: string
  onCreated?: () => void
}): ReactElement {
  useSyncExternalStore(spaceRegistry.subscribe, spaceRegistry.revision)
  const { t, locale } = useI18n()
  const fieldId = useId()
  const hydrated = useChatStore((state) => state.diskSessionHydrated)
  const creation = useWorkspaceCreation(folderId)
  const [browser, setBrowser] = useState<Nullable<SpaceDescriptor>>(null)
  const [url, setUrl] = useState('')
  const launch = async (space: SpaceDescriptor): Promise<void> => {
    if (await creation.createWorkspace(space, url)) onCreated?.()
  }
  return (
    <div className={cx('launcher')}>
      <div className={cx('choices')}>
        {spaceRegistry
          .list()
          .filter((space) => space.showInLauncher)
          .map((space) => {
            const view = getWorkspaceSpaceDescriptor(space.id)
            return (
              <Button
                key={space.id}
                className={cx('choice')}
                variant="outline"
                disabled={!hydrated || creation.busy}
                onClick={() => {
                  if (space.binding === 'site') setBrowser(space)
                  else void launch(space)
                }}
              >
                <WorkspaceSpaceIcon space={space.id} size={24} />
                <span className={cx('choiceTitle')}>{t(view.labelKey)}</span>
                <span className={cx('description')}>{t(view.hintKey)}</span>
              </Button>
            )
          })}
      </div>
      {browser && (
        <form
          className={cx('browserForm')}
          onSubmit={(event) => {
            event.preventDefault()
            void launch(browser)
          }}
        >
          <Label htmlFor={fieldId}>{t('browser.addressInput')}</Label>
          <Input
            id={fieldId}
            inputMode="url"
            value={url}
            disabled={creation.busy}
            onChange={(event) => setUrl(event.target.value)}
          />
          <Button type="submit" disabled={!hydrated || creation.busy || !url.trim()}>
            {t(creation.busy ? 'workspace.creating' : 'workspace.createAction')}
          </Button>
        </form>
      )}
      {creation.error && <p role="alert">{translateAppErrorMessage(locale, creation.error)}</p>}
    </div>
  )
}

export function WorkspaceStartSurface(): ReactElement {
  const { t } = useI18n()
  const navigate = useNavigate()
  const folderId = useChatStore((state) => state.chat.activeFolderId)
  return (
    <section className={cx('start')}>
      <h1>{t('workspace.startTitle')}</h1>
      <p className={cx('description')}>{t('workspace.startDescription')}</p>
      <WorkspaceLauncher folderId={folderId || undefined} />
      <Button variant="ghost" onClick={() => navigate('/people')}>
        {t('workspace.peopleAlternative')}
      </Button>
    </section>
  )
}

export function WorkspaceCreateDialog({
  folderId,
  onClose,
  onCreated,
}: {
  folderId: string
  onClose: () => void
  onCreated: () => void
}): ReactElement {
  const { t } = useI18n()
  return (
    <SettingsPanelDialog
      open
      title={t('workspace.addWorkspace')}
      description={t('workspace.startDescription')}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <WorkspaceLauncher folderId={folderId} onCreated={onCreated} />
    </SettingsPanelDialog>
  )
}
