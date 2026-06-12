import { PlusIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { SettingsSection } from '@velaros/ui/product/layout/Settings'

import { SkillManagementPanel } from '@components/business/skill'
import { SettingsSectionSearchPopover } from '@components/settings/shared/SettingsSectionSearchPopover'
import { useMemorySectionSearchPopover } from '@hooks/settings/memory/useMemorySectionSearchPopover'
import { useSkillSettings } from '@hooks/settings/skill/useSkillSettings'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/settings/skill/SkillSettingsPanel.module.css'

export function SkillSettingsPanel(): ReactElement {
  const vm = useSkillSettings()
  const sectionSearch = useMemorySectionSearchPopover()
  const { t } = useI18n()
  const { search, onCreate, ...panelProps } = vm

  return (
    <SettingsSection
      title={t('settings.tabSkills')}
      description={t('settings.skillSectionDescription')}
      titleAddon={
        <div className={styles.titleAddons}>
          <SettingsSectionSearchPopover
            open={sectionSearch.open}
            onOpenChange={sectionSearch.setOpen}
            panelRef={sectionSearch.panelRef}
            query={search.query}
            onQueryChange={search.setQuery}
            ariaLabelKey="settings.skillSectionSearchAriaLabel"
            placeholderKey="settings.skillSearchPlaceholder"
            anchorClassName={styles.searchAnchor}
            popoverClassName={styles.searchPopover}
            innerClassName={styles.searchPopoverInner}
            inputClassName={styles.searchInput}
            iconButtonClassName={styles.searchIconBtn}
          />
          <IconButton
            label={t('settings.skillCreate')}
            variant="ghost"
            size="icon-sm"
            className={styles.searchIconBtn}
            onClick={onCreate}
          >
            <PlusIcon size={18} />
          </IconButton>
        </div>
      }
    >
      <SkillManagementPanel {...panelProps} />
    </SettingsSection>
  )
}
