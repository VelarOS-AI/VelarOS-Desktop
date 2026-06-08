import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { Inline } from '@velaros/ui/primitives/layout/Inline'
import React, { memo } from 'react'
import { PlusIcon } from '@phosphor-icons/react'
import type { ChangeEvent, ReactElement, ReactNode, RefObject } from 'react'

import { ComposerAddMenu, type ComposerAddMenuProps } from './ComposerAddMenu'
import {
  ComposerPureChatToggle,
  type ComposerPureChatToggleProps,
} from './ComposerPureChatToggle'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ComposerToolbarLeadingProps {
  disabled: boolean
  fileInputRef: RefObject<Nullable<HTMLInputElement>>
  onHiddenFileInputChange: (event: ChangeEvent<HTMLInputElement>) => void
  showHiddenFileInput: boolean
  canShowComposerMenu: boolean
  addMenuProps: Nullable<ComposerAddMenuProps>
  attachFileLabel: string
  onFallbackAttachClick: () => void
  pureChatToggle?: Nullable<ComposerPureChatToggleProps>
  leftActions?: ReactNode
  bottomSlot?: ReactNode
}

function ComposerToolbarLeadingInner({
  disabled,
  fileInputRef,
  onHiddenFileInputChange,
  showHiddenFileInput,
  canShowComposerMenu,
  addMenuProps,
  attachFileLabel,
  onFallbackAttachClick,
  pureChatToggle,
  leftActions,
  bottomSlot,
}: ComposerToolbarLeadingProps): ReactElement {
  const showFallbackAttach = !canShowComposerMenu && showHiddenFileInput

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
      {pureChatToggle ? <ComposerPureChatToggle {...pureChatToggle} /> : null}
      {leftActions}
      {bottomSlot}
    </Inline>
  )
}

export const ComposerToolbarLeading = memo(ComposerToolbarLeadingInner)
ComposerToolbarLeading.displayName = 'ComposerToolbarLeading'
