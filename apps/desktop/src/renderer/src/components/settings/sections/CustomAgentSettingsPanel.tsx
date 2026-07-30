import { useState } from 'react'
import {
  ArrowClockwiseIcon,
  EyeIcon,
  FolderOpenIcon,
  PencilSimpleIcon,
  PlusIcon,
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
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'
import { BubbleTooltip } from '@velaros-ai/ui/primitives/overlays/Tooltip'
import { SettingsCard, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'
import { Streamdown } from 'streamdown'

import type {
  CustomAgentCardViewModel,
  CustomAgentMarketCardViewModel,
} from '@hooks/settings/useCustomAgentSettings'
import { useCustomAgentSettings } from '@hooks/settings/useCustomAgentSettings'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/settings/CustomAgentSettingsPanel.module.css'

function CustomAgentCard(props: {
  agent: CustomAgentCardViewModel
  onPreview: () => void
  onEdit: () => void
  onReveal: () => void
  onDelete: () => void
}): ReactElement {
  const { agent, onPreview, onEdit, onReveal, onDelete } = props
  const { t } = useI18n()
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  return (
    <SettingsCard className={styles.agentCard}>
      <div className={styles.agentMain}>
        <div className={styles.agentTitleRow}>
          <h3 className={styles.agentTitle}>{agent.name}</h3>
          <span className={styles.agentMeta}>{agent.baseLabel}</span>
          {!!agent.updatedLabel && <span className={styles.agentMeta}>{agent.updatedLabel}</span>}
          <Badge variant="outline">{agent.sourceLabel}</Badge>
        </div>
        {!!agent.description && <p className={styles.agentDescription}>{agent.description}</p>}
      </div>

      <div className={styles.agentActions}>
        <BubbleTooltip content={t('settings.agentPreviewAction')}>
          <IconButton
            label={t('settings.agentPreviewAction')}
            variant="ghost"
            size="icon-sm"
            onClick={onPreview}
          >
            <EyeIcon size={16} />
          </IconButton>
        </BubbleTooltip>
        {/* mod 贡献的 agent 只读：编辑/定位/删除都归 mod 那一个开关，本页不给第二套入口。 */}
        {!!agent.manageable && (
          <>
            <BubbleTooltip content={t('settings.agentEditAction')}>
              <IconButton
                label={t('settings.agentEditAction')}
                variant="ghost"
                size="icon-sm"
                onClick={onEdit}
              >
                <PencilSimpleIcon size={16} />
              </IconButton>
            </BubbleTooltip>
            <BubbleTooltip content={t('settings.agentRevealAction')}>
              <IconButton
                label={t('settings.agentRevealAction')}
                variant="ghost"
                size="icon-sm"
                onClick={onReveal}
              >
                <FolderOpenIcon size={16} />
              </IconButton>
            </BubbleTooltip>
            {confirmingDelete ? (
              <Button
                size="sm"
                variant="destructive"
                onMouseLeave={() => setConfirmingDelete(false)}
                onClick={onDelete}
              >
                {t('settings.agentDeleteConfirmAction')}
              </Button>
            ) : (
              <BubbleTooltip content={t('settings.agentDeleteAction')}>
                <IconButton
                  label={t('settings.agentDeleteAction')}
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setConfirmingDelete(true)}
                >
                  <TrashIcon size={16} />
                </IconButton>
              </BubbleTooltip>
            )}
          </>
        )}
      </div>
    </SettingsCard>
  )
}

function CustomAgentMarketCard(props: {
  agent: CustomAgentMarketCardViewModel
  onInstall: () => void
  onUninstall: () => void
}): ReactElement {
  const { agent, onInstall, onUninstall } = props

  return (
    <SettingsCard className={styles.agentCard}>
      <div className={styles.agentMain}>
        <div className={styles.agentTitleRow}>
          <h3 className={styles.agentTitle}>{agent.name}</h3>
          <span className={styles.agentMeta}>{agent.versionLabel}</span>
          {!!agent.trustLabel && <Badge variant="outline">{agent.trustLabel}</Badge>}
        </div>
        {!!agent.description && <p className={styles.agentDescription}>{agent.description}</p>}
        {!!agent.errorLabel && <p className={styles.errorText}>{agent.errorLabel}</p>}
      </div>

      <div className={styles.agentActions}>
        {agent.action.kind === 'installed' ? (
          <Badge variant="secondary">{agent.action.label}</Badge>
        ) : (
          <Button
            size="sm"
            variant={agent.action.kind === 'update' ? 'outline' : 'default'}
            disabled={agent.action.kind === 'busy'}
            onClick={onInstall}
          >
            {agent.action.label}
          </Button>
        )}
        {!!agent.uninstallLabel && (
          <Button
            size="sm"
            variant="ghost"
            disabled={agent.action.kind === 'busy'}
            onClick={onUninstall}
          >
            {agent.uninstallLabel}
          </Button>
        )}
      </div>
    </SettingsCard>
  )
}

export function CustomAgentSettingsPanel(): ReactElement {
  const { t } = useI18n()
  const model = useCustomAgentSettings()

  return (
    <SettingsSection
      title={t('settings.tabAgents')}
      description={t('settings.agentPageDescription')}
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
      <Tabs defaultValue="installed">
        <div className={styles.tabsToolbar}>
          <TabsList className={styles.tabsList}>
            <TabsTrigger value="installed">{t('settings.agentTabInstalled')}</TabsTrigger>
            <TabsTrigger value="market">{t('settings.agentTabMarket')}</TabsTrigger>
          </TabsList>
          <div className={styles.tabsActions}>
            <BubbleTooltip content={t('settings.agentImportAction')}>
              <IconButton
                label={t('settings.agentImportAction')}
                variant="ghost"
                size="icon-sm"
                onClick={model.importFile}
              >
                <UploadSimpleIcon size={17} />
              </IconButton>
            </BubbleTooltip>
            <BubbleTooltip content={t('settings.agentCreateAction')}>
              <IconButton
                label={t('settings.agentCreateAction')}
                variant="ghost"
                size="icon-sm"
                onClick={model.openCreateEditor}
              >
                <PlusIcon size={17} />
              </IconButton>
            </BubbleTooltip>
          </div>
        </div>

        <TabsContent value="installed" className={styles.list}>
          {isEmpty(model.agents) ? (
            <SettingsCard>
              <Empty
                className={styles.empty}
                title={t('settings.agentEmptyTitle')}
                description={t('settings.agentEmptyDescription')}
              />
            </SettingsCard>
          ) : (
            model.agents.map((agent) => (
              <CustomAgentCard
                key={agent.id}
                agent={agent}
                onPreview={() => model.openPreview(agent.id)}
                onEdit={() => model.openEditEditor(agent.id)}
                onReveal={() => model.revealAgent(agent.id)}
                onDelete={() => model.deleteAgent(agent.id)}
              />
            ))
          )}
        </TabsContent>

        <TabsContent value="market" className={styles.list}>
          {model.marketErrorLabel ? (
            <SettingsCard>
              <Empty className={styles.empty} title={model.marketErrorLabel} />
            </SettingsCard>
          ) : isEmpty(model.market) ? (
            <SettingsCard>
              <Empty className={styles.empty} title={t('settings.agentMarketEmpty')} />
            </SettingsCard>
          ) : (
            model.market.map((agent) => (
              <CustomAgentMarketCard
                key={agent.id}
                agent={agent}
                onInstall={() => model.installFromMarket(agent.id)}
                onUninstall={() => model.uninstallFromMarket(agent.id)}
              />
            ))
          )}
        </TabsContent>
      </Tabs>

      <Dialog open={model.preview.open} onOpenChange={(open) => !open && model.closePreview()}>
        <DialogContent className={styles.previewDialog}>
          <DialogHeader>
            <DialogTitle>{model.preview.title}</DialogTitle>
          </DialogHeader>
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

      <Dialog open={model.editor.open} onOpenChange={(open) => !open && model.closeEditor()}>
        <DialogContent className={styles.editorDialog}>
          <DialogHeader>
            <DialogTitle>
              {model.editor.id
                ? t('settings.agentEditorTitleEdit', { id: model.editor.id })
                : t('settings.agentEditorTitleNew')}
            </DialogTitle>
          </DialogHeader>
          <Textarea
            className={styles.editorTextarea}
            value={model.editor.content}
            spellCheck={false}
            onChange={(event) => model.setEditorContent(event.target.value)}
          />
          {!!model.editor.errorLabel && (
            <p className={styles.errorText}>{model.editor.errorLabel}</p>
          )}
          <div className={styles.editorFooter}>
            <Button variant="ghost" size="sm" onClick={model.closeEditor}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" disabled={model.editor.saving} onClick={model.saveEditor}>
              {t('settings.agentEditorSave')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  )
}
