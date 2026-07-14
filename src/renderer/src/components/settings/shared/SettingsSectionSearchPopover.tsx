import { MagnifyingGlassIcon } from '@phosphor-icons/react'
import type { ReactElement, RefObject } from 'react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { AnchoredPopover } from '@velaros/ui/primitives/overlays/AnchoredPopover'

import type { MessageKey } from '@/i18n'
import { useI18n } from '@/i18n'

export interface SettingsSectionSearchPopoverProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  panelRef: RefObject<Nullable<HTMLDivElement>>
  query: string
  onQueryChange: (value: string) => void
  ariaLabelKey: MessageKey
  placeholderKey: MessageKey
  disabled?: boolean
  anchorClassName?: string
  popoverClassName?: string
  innerClassName?: string
  inputClassName?: string
  iconButtonClassName?: string
}

export function SettingsSectionSearchPopover({
  open,
  onOpenChange,
  panelRef,
  query,
  onQueryChange,
  ariaLabelKey,
  placeholderKey,
  disabled = false,
  anchorClassName,
  popoverClassName,
  innerClassName,
  inputClassName,
  iconButtonClassName,
}: SettingsSectionSearchPopoverProps): ReactElement {
  const { t } = useI18n()

  return (
    <AnchoredPopover
      open={open}
      onOpenChange={onOpenChange}
      side="bottom"
      align="start"
      sideOffset={4}
      widthStrategy="content"
      anchorClassName={anchorClassName}
      className={popoverClassName}
      anchor={({ getAnchorProps }) => {
        const anchorProps = getAnchorProps<HTMLButtonElement>({ disabled })
        return (
          <IconButton
            {...anchorProps}
            label={t(ariaLabelKey)}
            variant="ghost"
            size="icon-sm"
            className={iconButtonClassName}
          >
            <MagnifyingGlassIcon size={18} />
          </IconButton>
        )
      }}
    >
      <div ref={panelRef} className={innerClassName}>
        <Input
          size="sm"
          className={inputClassName}
          value={query}
          placeholder={t(placeholderKey)}
          disabled={disabled}
          onChange={(event) => onQueryChange(event.target.value)}
          aria-label={t(placeholderKey)}
        />
      </div>
    </AnchoredPopover>
  )
}
