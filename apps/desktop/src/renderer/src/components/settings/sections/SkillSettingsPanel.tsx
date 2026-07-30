import {
  ArrowClockwiseIcon,
  DownloadSimpleIcon,
  EyeIcon,
  FolderOpenIcon,
  ProhibitIcon,
  TrashIcon,
  UploadSimpleIcon,
} from '@phosphor-icons/react'
import { isEmpty } from '@velaros-ai/core'
import {
  resolveStreamdownMarkdownMode,
  STREAMDOWN_MARKDOWN_CONTROLS,
  STREAMDOWN_MARKDOWN_LINK_SAFETY,
  STREAMDOWN_MARKDOWN_PLUGINS,
} from '@velaros-ai/ui/conversation/markdown/streamdownMarkdown.config'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Badge } from '@velaros-ai/ui/primitives/display/Badge'
import { Empty } from '@velaros-ai/ui/primitives/display/Empty'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'
import { Dialog, DialogContent, DialogTitle } from '@velaros-ai/ui/primitives/overlays/Dialog'
import { BubbleTooltip } from '@velaros-ai/ui/primitives/overlays/Tooltip'
import { SettingsCard, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'
import { Streamdown } from 'streamdown'

import type {
  InstalledSkillCardViewModel,
  MarketSkillCardViewModel,
} from '@hooks/settings/useSkillMarketplaceSettings'
import { useSkillMarketplaceSettings } from '@hooks/settings/useSkillMarketplaceSettings'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/settings/SkillSettingsPanel.module.css'

function InstalledSkillCard(props: {
  skill: InstalledSkillCardViewModel
  confirmingDelete: boolean
  onPreview: () => void
  onExport: () => void
  onReveal: () => void
  onSetEnabled: (enabled: boolean) => void
  onRequestDelete: () => void
  onCancelDelete: () => void
  onDelete: () => void
}): ReactElement {
  const {
    skill,
    confirmingDelete,
    onPreview,
    onExport,
    onReveal,
    onSetEnabled,
    onRequestDelete,
    onCancelDelete,
    onDelete,
  } = props
  const { t } = useI18n()

  return (
    <SettingsCard className={styles.skillCard} data-enabled={skill.enabled}>
      <div className={styles.skillMain}>
        <div className={styles.skillTitleRow}>
          <h3 className={styles.skillTitle}>{skill.name}</h3>
          {!!skill.versionLabel && <span className={styles.skillMeta}>{skill.versionLabel}</span>}
          {!!skill.updatedLabel && <span className={styles.skillMeta}>{skill.updatedLabel}</span>}
          {!!skill.sourceLabel && <Badge variant="outline">{skill.sourceLabel}</Badge>}
          {!!skill.systemKindLabel && <Badge variant="secondary">{skill.systemKindLabel}</Badge>}
        </div>
        {!!skill.description && <p className={styles.skillDescription}>{skill.description}</p>}
      </div>

      <div className={styles.skillActions}>
        {skill.toggleable && (
          <BubbleTooltip content={skill.toggleEnabledLabel}>
            <IconButton
              label={skill.toggleEnabledLabel}
              variant="ghost"
              size="icon-sm"
              onClick={() => onSetEnabled(!skill.enabled)}
            >
              <ProhibitIcon size={16} weight={skill.enabled ? 'regular' : 'fill'} />
            </IconButton>
          </BubbleTooltip>
        )}
        <BubbleTooltip content={t('settings.skillPreviewAction')}>
          <IconButton
            label={t('settings.skillPreviewAction')}
            variant="ghost"
            size="icon-sm"
            onClick={onPreview}
          >
            <EyeIcon size={16} />
          </IconButton>
        </BubbleTooltip>
        <BubbleTooltip content={t('settings.skillExportAction')}>
          <IconButton
            label={t('settings.skillExportAction')}
            variant="ghost"
            size="icon-sm"
            onClick={onExport}
          >
            <DownloadSimpleIcon size={16} />
          </IconButton>
        </BubbleTooltip>
        {!!skill.revealable && (
          <BubbleTooltip content={t('settings.skillRevealAction')}>
            <IconButton
              label={t('settings.skillRevealAction')}
              variant="ghost"
              size="icon-sm"
              onClick={onReveal}
            >
              <FolderOpenIcon size={16} />
            </IconButton>
          </BubbleTooltip>
        )}
        {skill.deletable ? (
          confirmingDelete ? (
            <Button
              size="sm"
              variant="destructive"
              onMouseLeave={onCancelDelete}
              onClick={onDelete}
            >
              {t('settings.skillDeleteConfirmAction')}
            </Button>
          ) : (
            <BubbleTooltip content={t('settings.skillDeleteAction')}>
              <IconButton
                label={t('settings.skillDeleteAction')}
                variant="ghost"
                size="icon-sm"
                onClick={onRequestDelete}
              >
                <TrashIcon size={16} />
              </IconButton>
            </BubbleTooltip>
          )
        ) : null}
      </div>
    </SettingsCard>
  )
}

function MarketSkillCard(props: {
  skill: MarketSkillCardViewModel
  onInstall: () => void
  onUninstall: () => void
}): ReactElement {
  const { skill, onInstall, onUninstall } = props

  return (
    <SettingsCard
      className={styles.skillCard}
      data-tour-id={skill.id === 'velaros-control' ? 'skill-card-velaros-control' : undefined}
    >
      <div className={styles.skillMain}>
        <div className={styles.skillTitleRow}>
          <h3 className={styles.skillTitle}>{skill.name}</h3>
          <span className={styles.skillMeta}>{skill.versionLabel}</span>
          {!!skill.trustLabel && <Badge variant="outline">{skill.trustLabel}</Badge>}
        </div>
        {!!skill.description && <p className={styles.skillDescription}>{skill.description}</p>}
        {!!skill.errorLabel && <p className={styles.errorText}>{skill.errorLabel}</p>}
      </div>

      <div className={styles.skillActions}>
        {skill.action.kind === 'installed' ? (
          <Badge variant="secondary">{skill.action.label}</Badge>
        ) : (
          <Button
            size="sm"
            variant={skill.action.kind === 'update' ? 'outline' : 'default'}
            disabled={skill.action.kind === 'busy'}
            onClick={onInstall}
          >
            {skill.action.label}
          </Button>
        )}
        {!!skill.uninstallLabel && (
          <Button
            size="sm"
            variant="ghost"
            disabled={skill.action.kind === 'busy'}
            onClick={onUninstall}
          >
            {skill.uninstallLabel}
          </Button>
        )}
      </div>
    </SettingsCard>
  )
}

export function SkillSettingsPanel(): ReactElement {
  const { t } = useI18n()
  const model = useSkillMarketplaceSettings()
  const visibleInstalledSkills = model.installed.filter((skill) => skill.userVisible)
  const hiddenInstalledSkills = model.installed.filter((skill) => !skill.userVisible)

  const renderInstalledSkillCard = (skill: InstalledSkillCardViewModel): ReactElement => (
    <InstalledSkillCard
      key={skill.id}
      skill={skill}
      confirmingDelete={model.confirmingDeleteSkillId === skill.id}
      onPreview={() => model.openPreview(skill.id)}
      onExport={() => model.exportFile(skill.id)}
      onReveal={() => model.revealSkill(skill.id)}
      onSetEnabled={(enabled) => model.setSkillEnabled(skill.id, enabled)}
      onRequestDelete={() => model.requestDeleteSkill(skill.id)}
      onCancelDelete={model.cancelDeleteSkill}
      onDelete={() => model.deleteSkill(skill.id)}
    />
  )

  return (
    <SettingsSection
      title={t('settings.tabSkills')}
      description={t('settings.skillPageDescription')}
      titleAddon={
        <div className={styles.titleAddons}>
          <IconButton
            label={t('common.refresh')}
            variant="ghost"
            size="icon-sm"
            disabled={model.loading}
            onClick={model.refresh}
          >
            <ArrowClockwiseIcon size={17} />
          </IconButton>
        </div>
      }
    >
      <Tabs defaultValue="installed" data-tour-id="skill-settings-options">
        <div className={styles.tabsToolbar}>
          <TabsList className={styles.tabsList}>
            <TabsTrigger value="installed">{t('settings.skillTabInstalled')}</TabsTrigger>
            <TabsTrigger value="market" data-tour-id="skill-market-tab">
              {t('settings.skillTabMarket')}
            </TabsTrigger>
          </TabsList>
          <IconButton
            className={styles.importAction}
            label={t('settings.skillImportAction')}
            variant="ghost"
            size="icon-sm"
            onClick={model.importFile}
          >
            <UploadSimpleIcon size={17} />
          </IconButton>
        </div>

        <TabsContent value="installed" className={styles.tabContent}>
          {isEmpty(model.installed) ? (
            <SettingsCard>
              <Empty
                className={styles.empty}
                title={t('settings.skillInstalledEmptyTitle')}
                description={t('settings.skillInstalledEmptyDescription')}
              />
            </SettingsCard>
          ) : (
            <>
              {visibleInstalledSkills.map(renderInstalledSkillCard)}
              {!isEmpty(hiddenInstalledSkills) && (
                <div className={styles.hiddenSkillGroup}>
                  <div className={styles.hiddenSkillHeader}>
                    <h3 className={styles.hiddenSkillTitle}>
                      {t('settings.skillHiddenSectionTitle')}
                    </h3>
                    <p className={styles.hiddenSkillDescription}>
                      {t('settings.skillHiddenSectionDescription')}
                    </p>
                  </div>
                  {hiddenInstalledSkills.map(renderInstalledSkillCard)}
                </div>
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="market" className={styles.tabContent}>
          {model.marketErrorLabel ? (
            <SettingsCard>
              <Empty className={styles.empty} title={model.marketErrorLabel} />
            </SettingsCard>
          ) : isEmpty(model.market) ? (
            <SettingsCard>
              <Empty className={styles.empty} title={t('settings.skillMarketEmpty')} />
            </SettingsCard>
          ) : (
            model.market.map((skill) => (
              <MarketSkillCard
                key={skill.id}
                skill={skill}
                onInstall={() => model.installFromMarket(skill.id)}
                onUninstall={() => model.uninstallFromMarket(skill.id)}
              />
            ))
          )}
        </TabsContent>
      </Tabs>

      <Dialog open={model.preview.open} onOpenChange={(open) => !open && model.closePreview()}>
        <DialogContent className={styles.previewDialog}>
          <DialogTitle className={styles.previewDialogTitleHidden}>
            {model.preview.title}
          </DialogTitle>
          <div className={styles.previewBody}>
            <Streamdown
              mode={resolveStreamdownMarkdownMode({ isStreaming: false })}
              plugins={STREAMDOWN_MARKDOWN_PLUGINS}
              controls={STREAMDOWN_MARKDOWN_CONTROLS}
              linkSafety={STREAMDOWN_MARKDOWN_LINK_SAFETY}
            >
              {model.preview.content}
            </Streamdown>
          </div>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  )
}
