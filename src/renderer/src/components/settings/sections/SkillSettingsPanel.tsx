import { MagnifyingGlassIcon, PlusIcon } from '@phosphor-icons/react'
import type { ReactElement, RefObject } from 'react'

import { AnchoredPopover, IconButton, Input } from '@velaros/ui-foundation'
import { SettingsSection } from '@velaros/ui-velar'

import { SkillManagementPanel } from '@components/business/skill'
import { useMemorySectionSearchPopover } from '@hooks/settings/memory/useMemorySectionSearchPopover'
import { useSkillSettings } from '@hooks/settings/skill/useSkillSettings'
import { useI18n } from '@/i18n/core/I18nProvider'

import styles from '@/styles/components/settings/skill/SkillSettingsPanel.module.css'

function SkillSectionSearchPopover({
  open,
  onOpenChange,
  panelRef,
  query,
  onQueryChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  panelRef: RefObject<HTMLDivElement | null>
  query: string
  onQueryChange: (value: string) => void
}): ReactElement {
  const { t } = useI18n()

  return (
    <AnchoredPopover
      open={open}
      onOpenChange={onOpenChange}
      side="bottom"
      align="start"
      sideOffset={4}
      widthStrategy="content"
      anchorClassName={styles.searchAnchor}
      className={styles.searchPopover}
      anchor={({ getAnchorProps }) => {
        const anchorProps = getAnchorProps<HTMLButtonElement>({})
        return (
          <IconButton
            {...anchorProps}
            label={t('settings.skillSectionSearchAriaLabel')}
            variant="ghost"
            size="icon-sm"
            className={styles.searchIconBtn}
          >
            <MagnifyingGlassIcon size={18} />
          </IconButton>
        )
      }}
    >
      <div ref={panelRef} className={styles.searchPopoverInner}>
        <Input
          size="sm"
          className={styles.searchInput}
          value={query}
          placeholder={t('settings.skillSearchPlaceholder')}
          onChange={(event) => onQueryChange(event.target.value)}
          aria-label={t('settings.skillSearchPlaceholder')}
        />
      </div>
    </AnchoredPopover>
  )
}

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
          <SkillSectionSearchPopover
            open={sectionSearch.open}
            onOpenChange={sectionSearch.setOpen}
            panelRef={sectionSearch.panelRef}
            query={search.query}
            onQueryChange={search.setQuery}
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
