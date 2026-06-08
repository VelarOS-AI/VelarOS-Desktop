import { CaretRightIcon, PlusIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import { BusinessCascadingMenu } from '@components/business/menu'
import { useComposerAddMenuViewModel } from '@hooks/chat/composer/useComposerAddMenuViewModel'

import type { ComposerAddMenuProps } from './addMenu/composerAddMenu.types'
import { ComposerAddMenuFullAccessDialog } from './addMenu/ComposerAddMenuFullAccessDialog'
import { ComposerAddMenuPrimaryPanel } from './addMenu/ComposerAddMenuPrimaryPanel'
import { ComposerAddMenuSubmenuSections } from './addMenu/ComposerAddMenuSubmenuSections'

export type {
  ComposerAddMenuAttachmentsProps,
  ComposerAddMenuChromeProps,
  ComposerAddMenuExecutionProps,
  ComposerAddMenuFeaturesProps,
  ComposerAddMenuMenuProps,
  ComposerAddMenuOrchestratorProps,
  ComposerAddMenuProps,
  ComposerAddMenuRunProfileProps,
} from './addMenu/composerAddMenu.types'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export function ComposerAddMenu({
  chrome: { disabled, t, anchorMenuLabel },
  menu: {
    menuOpen,
    onMenuOpenChange,
    activeSubmenuId,
    onActiveSubmenuChangeFromCascading,
    onCloseSubmenus,
  },
  attachments,
  execution,
  runProfile,
  orchestrator,
  features,
}: ComposerAddMenuProps): ReactElement {
  const {
    fullAccessConfirmOpen,
    setFullAccessConfirmOpen,
    browserControlDetailOpen,
    setBrowserControlDetailOpen,
    permissionOptions,
    handlePermissionSelect,
    confirmFullAccess,
  } = useComposerAddMenuViewModel({
    permissionApprovalMode: execution.permissionApprovalMode,
    updatePermissionApprovalMode: execution.updatePermissionApprovalMode,
    activeSubmenuId,
    menuOpen,
    t,
  })
  const SubmenuDisclosureIcon = CaretRightIcon

  return (
    <>
      <BusinessCascadingMenu
        open={menuOpen}
        onOpenChange={onMenuOpenChange}
        activeSubmenuId={activeSubmenuId}
        onActiveSubmenuChange={onActiveSubmenuChangeFromCascading}
        onCloseSubmenus={onCloseSubmenus}
        anchorClassName={styles.composerMenuAnchor}
        className={styles.composerMenuContent}
        side="top"
        align="start"
        sideOffset={8}
        anchor={({ getAnchorProps }) => (
          <IconButton
            {...getAnchorProps<HTMLButtonElement>({
              disabled,
            })}
            label={anchorMenuLabel}
            size="icon"
            disabled={disabled}
            className={styles.attachButton}
          >
            <PlusIcon size={14} weight="bold" />
          </IconButton>
        )}
      >
        {(menu) => (
          <>
            <ComposerAddMenuPrimaryPanel
              menu={menu}
              disabled={disabled}
              t={t}
              SubmenuDisclosureIcon={SubmenuDisclosureIcon}
              attachments={attachments}
              execution={execution}
              runProfile={runProfile}
              orchestrator={orchestrator}
              features={features}
            />
            <ComposerAddMenuSubmenuSections
              menu={menu}
              disabled={disabled}
              t={t}
              SubmenuDisclosureIcon={SubmenuDisclosureIcon}
              activeSubmenuId={activeSubmenuId}
              execution={execution}
              orchestrator={orchestrator}
              runProfile={runProfile}
              features={features}
              permissionOptions={permissionOptions}
              handlePermissionSelect={handlePermissionSelect}
              browserControlDetailOpen={browserControlDetailOpen}
              setBrowserControlDetailOpen={setBrowserControlDetailOpen}
            />
          </>
        )}
      </BusinessCascadingMenu>
      <ComposerAddMenuFullAccessDialog
        open={fullAccessConfirmOpen}
        onOpenChange={setFullAccessConfirmOpen}
        onConfirm={confirmFullAccess}
        t={t}
      />
    </>
  )
}
