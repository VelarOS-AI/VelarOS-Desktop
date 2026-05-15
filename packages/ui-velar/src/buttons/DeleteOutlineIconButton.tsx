import { memo, type ReactElement, type ReactNode } from 'react'
import { TrashIcon } from '@phosphor-icons/react'

import { IconButton, type IconButtonProps } from '@velaros/ui-foundation/buttons/IconButton'

export type DeleteOutlineIconButtonProps = Omit<IconButtonProps, 'variant' | 'children'> & {
  children?: ReactNode
  /**
   * When true, use a red outline border. When false (default), borderless red “ghost” delete.
   */
  bordered?: boolean
}

/**
 * Delete control for toolbars and docks. Default is borderless red (`destructiveGhost`);
 * set `bordered` for a red outline (`destructiveOutline`).
 */
export const DeleteOutlineIconButton = memo(function DeleteOutlineIconButton({
  children,
  bordered = false,
  ...rest
}: DeleteOutlineIconButtonProps): ReactElement {
  return (
    <IconButton variant={bordered ? 'destructiveOutline' : 'destructiveGhost'} size="icon-sm" {...rest}>
      {children ?? <TrashIcon size={18} />}
    </IconButton>
  )
})

DeleteOutlineIconButton.displayName = 'DeleteOutlineIconButton'
