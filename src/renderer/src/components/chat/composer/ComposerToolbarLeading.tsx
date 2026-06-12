import React, { memo } from 'react'
import { ListChecksIcon, PlusIcon, TargetIcon } from '@phosphor-icons/react'
import type { ChangeEvent, ReactElement, ReactNode, RefObject } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { Inline } from '@velaros/ui/primitives/layout/Inline'

import type { MessageKey } from '@/i18n'

import { ComposerAddMenu, type ComposerAddMenuProps } from './ComposerAddMenu'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ComposerToolbarLeadingProps {
  t: (key: MessageKey) => string
  disabled: boolean
  fileInputRef: RefObject<Nullable<HTMLInputElement>>
  onHiddenFileInputChange: (event: ChangeEvent<HTMLInputElement>) => void
  showHiddenFileInput: boolean
  canShowComposerMenu: boolean
  addMenuProps: Nullable<ComposerAddMenuProps>
  attachFileLabel: string
  onFallbackAttachClick: () => void
  canTogglePlanFeature: boolean
  planModeActive: boolean
  onPlanModeChange: (enabled: boolean) => void
  canToggleGoalMode: boolean
  goalModeActive: boolean
  onGoalModeChange?: (enabled: boolean) => void
  leftActions?: ReactNode
  bottomSlot?: ReactNode
}

function ComposerToolbarLeadingInner({
  t,
  disabled,
  fileInputRef,
  onHiddenFileInputChange,
  showHiddenFileInput,
  canShowComposerMenu,
  addMenuProps,
  attachFileLabel,
  onFallbackAttachClick,
  canTogglePlanFeature,
  planModeActive,
  onPlanModeChange,
  canToggleGoalMode,
  goalModeActive,
  onGoalModeChange,
  leftActions,
  bottomSlot,
}: ComposerToolbarLeadingProps): ReactElement {
  const showFallbackAttach = !canShowComposerMenu && showHiddenFileInput
  const canShowGoalToggle = canToggleGoalMode && !!onGoalModeChange

  return (
    <Inline className={styles.toolbarLeft} gap="sm">
      {showHiddenFileInput && (
        <Input
          ref={fileInputRef}
          type="file"
          multiple
          variant="ghost"
          size="sm"
          onChange={onHiddenFileInputChange}
          className={styles.fileInputHidden}
          disabled={disabled}
        />
      )}
      {canShowComposerMenu && addMenuProps ? (
        <ComposerAddMenu {...addMenuProps} />
      ) : showFallbackAttach ? (
        <IconButton
          label={attachFileLabel}
          size="icon"
          onClick={onFallbackAttachClick}
          disabled={disabled}
          className={styles.attachButton}
        >
          <PlusIcon size={16} weight="bold" />
        </IconButton>
      ) : null}
      {canTogglePlanFeature && (
        <Button
          variant="ghost"
          size="sm"
          active={planModeActive}
          className={styles.composerModeToggle}
          data-plugin-id="plan"
          aria-pressed={planModeActive}
          title={t('chat.composerPlanModeHint')}
          disabled={disabled}
          onClick={() => onPlanModeChange(!planModeActive)}
        >
          <ListChecksIcon size={13} weight="bold" />
          {t('chat.composerPlanMode')}
        </Button>
      )}
      {canShowGoalToggle && (
        <Button
          variant="ghost"
          size="sm"
          active={goalModeActive}
          className={styles.composerModeToggle}
          data-plugin-id="goal-mode"
          aria-pressed={goalModeActive}
          title={t('chat.composerGoalModeHint')}
          disabled={disabled}
          onClick={() => onGoalModeChange?.(!goalModeActive)}
        >
          <TargetIcon size={13} weight="bold" />
          {t('chat.composerGoalMode')}
        </Button>
      )}
      {leftActions}
      {bottomSlot}
    </Inline>
  )
}

export const ComposerToolbarLeading = memo(ComposerToolbarLeadingInner)
ComposerToolbarLeading.displayName = 'ComposerToolbarLeading'
