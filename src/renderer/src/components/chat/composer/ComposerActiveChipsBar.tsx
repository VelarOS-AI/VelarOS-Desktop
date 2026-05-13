import type { ReactElement } from 'react'
import { FileCodeIcon, ShieldCheckIcon } from '@phosphor-icons/react'
import { Inline } from '@velaros/ui-foundation'
import type { MessageKey } from '@/i18n'
import type { ChatInputPromptFeatureGroupOption, ChatInputSkillOption } from './chatInputTypes'
import { ComposerActiveChip } from './ComposerActiveChip'
import styles from '@/styles/components/chat/composer/ChatInput.module.css'
import { StyleUtils } from '@utils/style/style.utils'

const cx = StyleUtils.bindCx(styles)

export interface ComposerActiveChipsBarProps {
  t: (key: MessageKey) => string
  disabled: boolean
  isOrchestratorModeActive: boolean
  activePluginOptions: ChatInputPromptFeatureGroupOption[]
  activeSkillOptions: ChatInputSkillOption[]
  updateOrchestratorMode: (next: boolean) => void
  updatePromptFeatureGroup: (option: ChatInputPromptFeatureGroupOption, enabled: boolean) => void
  updateSelectedSkill: (skillId: string, selected: boolean) => void
}

export function ComposerActiveChipsBar({
  t,
  disabled,
  isOrchestratorModeActive,
  activePluginOptions,
  activeSkillOptions,
  updateOrchestratorMode,
  updatePromptFeatureGroup,
  updateSelectedSkill,
}: ComposerActiveChipsBarProps): ReactElement | null {
  if (
    !isOrchestratorModeActive &&
    !activePluginOptions.length &&
    !activeSkillOptions.length
  ) {
    return null
  }

  return (
    <Inline className={styles.activePluginBar} gap="sm" wrap="wrap">
      {isOrchestratorModeActive && (
        <ComposerActiveChip
          chipDataPluginId="orchestrator"
          title={t('chat.composerOrchestratorMode')}
          label={t('chat.composerOrchestratorMode')}
          icon={<ShieldCheckIcon size={12} weight="fill" />}
          disabled={disabled}
          onRemove={() => updateOrchestratorMode(false)}
          removeAriaLabel={t('chat.composerOrchestratorMode')}
        />
      )}
      {activePluginOptions.map((option) => {
        const Icon = option.icon

        return (
          <ComposerActiveChip
            key={option.id}
            chipDataPluginId={option.id}
            title={t(option.labelKey)}
            label={t(option.labelKey)}
            icon={<Icon size={12} weight="fill" />}
            disabled={disabled}
            onRemove={() => updatePromptFeatureGroup(option, false)}
            removeAriaLabel={t(option.labelKey)}
          />
        )
      })}
      {activeSkillOptions.map((skill) => (
        <ComposerActiveChip
          key={skill.id}
          className={cx('activePluginChip', 'activeSkillChip')}
          chipDataSkillId={skill.id}
          title={skill.description || skill.label}
          label={skill.label}
          icon={<FileCodeIcon size={12} weight="fill" />}
          disabled={disabled}
          onRemove={() => updateSelectedSkill(skill.id, false)}
          removeAriaLabel={skill.label}
        />
      ))}
    </Inline>
  )
}
