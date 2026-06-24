import { type ReactElement, type ReactNode, useMemo } from 'react'
import { XIcon } from '@phosphor-icons/react'

import { Text } from '@velaros/ui/primitives/display/Text'

import { useIsDarkMode } from '@/hooks/style/useIsDarkMode'
import { resolveComposerChipTintedForegroundStyle } from '@/utils/style/tintedSurfacePresets'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ComposerActiveChipProps {
  /** Defaults to `activePluginChip` */
  className?: string
  chipDataPluginId?: string
  chipDataSkillId?: string
  tone?: 'default' | 'experimental'
  title: string
  label: ReactNode
  icon: ReactNode
  disabled?: boolean
  onRemove?: () => void
  removeAriaLabel?: string
  showRemoveButton?: boolean
}

export function ComposerActiveChip({
  className,
  chipDataPluginId,
  chipDataSkillId,
  tone = 'default',
  title,
  label,
  icon,
  disabled,
  onRemove,
  removeAriaLabel,
  showRemoveButton,
}: ComposerActiveChipProps): ReactElement {
  const canShowRemoveButton = (showRemoveButton ?? !!onRemove) && !!onRemove
  const isDarkMode = useIsDarkMode()
  const foregroundStyle = useMemo(
    () =>
      resolveComposerChipTintedForegroundStyle(
        { chipDataPluginId, chipDataSkillId, tone },
        isDarkMode
      ),
    [chipDataPluginId, chipDataSkillId, isDarkMode, tone]
  )

  return (
    <div
      className={className ?? styles.activePluginChip}
      data-plugin-id={chipDataPluginId}
      data-skill-id={chipDataSkillId}
      data-tone={tone}
      data-removable={canShowRemoveButton ? 'true' : 'false'}
      title={title}
      style={foregroundStyle}
    >
      {canShowRemoveButton ? (
        <button
          type="button"
          className={styles.activePluginLeadingRemoveButton}
          title={removeAriaLabel ?? title}
          onClick={onRemove}
          disabled={disabled}
          aria-label={removeAriaLabel ?? title}
        >
          <span className={styles.activePluginIconDefault}>{icon}</span>
          <XIcon size={8} className={styles.activePluginIconRemove} />
        </button>
      ) : (
        <span className={styles.activePluginIcon}>{icon}</span>
      )}
      <Text className={styles.activePluginLabel}>{label}</Text>
    </div>
  )
}
