import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import { useMemorySettings } from '@hooks/settings/useMemorySettings'
import { useI18n } from '@/i18n'

/**
 * 权威层后端 id。这两个是**产品语义**（记忆内容住在文件里 vs 住在记忆树里），
 * 界面据此换文案；派生索引与第三方后端一律走通用展示，不进这张表。
 */
const FilesBackendId = 'files'
const TreeBackendId = 'tree'

export function MemorySettingsSection(): ReactElement {
  const { t } = useI18n()
  const memory = useMemorySettings()
  const diagnostics = memory.diagnostics
  const store = memory.storeOverview
  const disabled = !memory.config.enabled

  return (
    <SettingsSection
      title={t('settings.memoryTitle')}
      description={t('settings.memoryDescription')}
    >
      <SettingsSection
        title={t('settings.memoryOverviewTitle')}
        data-tour-id="memory-settings-options"
      >
        <SettingsCard>
          <SettingsRow
            title={t('settings.memoryEnabledLabel')}
            description={t('settings.memoryEnabledHint')}
          >
            <Switch
              size="sm"
              checked={memory.config.enabled}
              onCheckedChange={(enabled) => memory.updateConfig({ enabled })}
            />
          </SettingsRow>
          <SettingsRow
            title={t('settings.memoryBackgroundGrowthLabel')}
            description={t('settings.memoryBackgroundGrowthHint')}
          >
            <Switch
              size="sm"
              checked={memory.config.backgroundGrowthEnabled}
              disabled={disabled}
              onCheckedChange={(backgroundGrowthEnabled) =>
                memory.updateConfig({ backgroundGrowthEnabled })
              }
            />
          </SettingsRow>
          <SettingsRow
            title={t('settings.memoryAllowBatteryGrowthLabel')}
            description={t('settings.memoryAllowBatteryGrowthHint')}
          >
            <Switch
              size="sm"
              checked={memory.config.allowBatteryGrowth}
              disabled={disabled || !memory.config.backgroundGrowthEnabled}
              onCheckedChange={(allowBatteryGrowth) =>
                memory.updateConfig({ allowBatteryGrowth })
              }
            />
          </SettingsRow>
          <SettingsRow
            title={t('settings.memoryAutomaticDeepRecallLabel')}
            description={t('settings.memoryAutomaticDeepRecallHint')}
          >
            <Switch
              size="sm"
              checked={memory.config.automaticDeepRecallEnabled}
              onCheckedChange={(automaticDeepRecallEnabled) =>
                memory.updateConfig({ automaticDeepRecallEnabled })
              }
            />
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t('settings.memoryCaptureTitle')}
        description={t('settings.memoryCaptureDescription')}
      >
        <SettingsCard>
          {(
            [
              ['chat', 'settings.memoryCaptureChatLabel', 'settings.memoryCaptureChatHint'],
              ['workspace', 'settings.memoryCaptureWorkspaceLabel', 'settings.memoryCaptureWorkspaceHint'],
              ['computerUse', 'settings.memoryCaptureComputerUseLabel', 'settings.memoryCaptureComputerUseHint'],
              ['execution', 'settings.memoryCaptureExecutionLabel', 'settings.memoryCaptureExecutionHint'],
            ] as const
          ).map(([source, label, hint]) => (
            <SettingsRow key={source} title={t(label)} description={t(hint)}>
              <Switch
                size="sm"
                checked={memory.config.capture[source]}
                disabled={disabled}
                onCheckedChange={(enabled) =>
                  memory.updateConfig({ capture: { [source]: enabled } })
                }
              />
            </SettingsRow>
          ))}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t('settings.memoryDiagnosticsTitle')}
        description={t('settings.memoryDiagnosticsDescription')}
      >
        <SettingsCard>
          <SettingsRow
            title={t('settings.memoryRuntimeStatusLabel')}
            description={
              diagnostics
                ? t('settings.memoryRuntimeStatusSummary', {
                    evidence: diagnostics.evidenceCount,
                    claims: diagnostics.claimCount,
                    pending: diagnostics.pendingEvidenceCount,
                    version: diagnostics.treeVersion,
                  })
                : t('settings.memoryRuntimeStatusLoading')
            }
          >
            <Inline gap="sm">
              <Button size="sm" variant="outline" disabled={memory.loading} onClick={memory.refresh}>
                {t('settings.memoryRefreshAction')}
              </Button>
              <Button size="sm" disabled={memory.running} onClick={memory.runNow}>
                {memory.running
                  ? t('settings.memoryRunInProgress')
                  : t('settings.memoryRunNowAction')}
              </Button>
            </Inline>
          </SettingsRow>
          <SettingsRow
            title={t('settings.memoryTreeStateLabel')}
            description={t('settings.memoryTreeStateHint')}
          >
            <span>
              {diagnostics
                ? t('settings.memoryTreeStateValue', {
                    concepts: diagnostics.conceptCount,
                    episodes: diagnostics.episodeCount,
                    relations: diagnostics.relationCount,
                    nodes: diagnostics.treeNodeCount,
                  })
                : '—'}
            </span>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t('settings.memoryBackendTitle')}
        description={t('settings.memoryBackendDescription')}
      >
        <SettingsCard>
          <SettingsRow
            title={t('settings.memoryBackendActiveLabel')}
            description={
              store
                ? t('settings.memoryBackendActiveSummary', {
                    items: store.itemCount,
                    pending: store.pendingCount,
                  })
                : undefined
            }
          >
            <span>
              {store
                ? t('settings.memoryBackendActiveValue', {
                    name: store.active.displayName,
                    id: store.active.id,
                    verbs: store.active.verbs.join(' · '),
                  })
                : '—'}
            </span>
          </SettingsRow>
          {/*
            权威层住在哪，是文件记忆唯一要讲清楚的事：它的卖点就是「人可读、可手改、可 diff」，
            而一个找不到文件夹的文件后端等于没有这个卖点。存量用户被钉在记忆树上时换另一段
            文案——那一段必须如实说明「为什么没自动搬」以及「手动切会发生什么」。
          */}
          {store?.active.id === FilesBackendId && (
            <SettingsRow
              title={t('settings.memoryBackendAuthorityLayoutLabel')}
              description={t('settings.memoryBackendAuthorityLayoutHint')}
            />
          )}
          {store?.active.id === TreeBackendId && (
            <SettingsRow
              title={t('settings.memoryBackendLegacyTreeLabel')}
              description={t('settings.memoryBackendLegacyTreeHint')}
            />
          )}
          <SettingsRow
            title={t('settings.memoryBackendRegisteredLabel')}
            description={t('settings.memoryBackendRegisteredHint')}
          >
            <span>
              {store && store.registered.length > 0
                ? store.registered
                    .map(
                      (backend) =>
                        `${backend.id}（${
                          backend.role === 'authority'
                            ? t('settings.memoryBackendRoleAuthority')
                            : t('settings.memoryBackendRoleDerived')
                        }）`
                    )
                    .join(' · ')
                : '—'}
            </span>
          </SettingsRow>
          <SettingsRow
            title={t('settings.memoryBackendDerivedLabel')}
            description={t('settings.memoryBackendDerivedHint')}
          >
            <Inline gap="sm">
              <span>
                {!store || store.derived.length === 0
                  ? t('settings.memoryBackendDerivedEmpty')
                  : store.derived
                      .map((index) =>
                        [
                          index.itemCount === null
                            ? t('settings.memoryBackendDerivedUnknownCount', { name: index.id })
                            : t('settings.memoryBackendDerivedValue', {
                                name: index.id,
                                items: index.itemCount,
                              }),
                          index.stale
                            ? t('settings.memoryBackendDerivedStale')
                            : t('settings.memoryBackendDerivedFresh'),
                        ].join(' · ')
                      )
                      .join(' | ')}
              </span>
              {/* 权威层枚举不出来时重建必然失败，那就别给一个能按的按钮（读数照常展示）。 */}
              {!!(store && store.derived.length > 0 && store.canRebuildDerivedIndexes) && (
                <Button
                  size="sm"
                  variant={store.hasStaleDerivedIndex ? 'default' : 'outline'}
                  disabled={memory.rebuilding}
                  onClick={memory.rebuildDerivedIndexes}
                >
                  {memory.rebuilding
                    ? t('settings.memoryBackendRebuildInProgress')
                    : t('settings.memoryBackendRebuildAction')}
                </Button>
              )}
              {!!(store && store.derived.length > 0 && !store.canRebuildDerivedIndexes) && (
                <span>{t('settings.memoryBackendRebuildUnavailable')}</span>
              )}
            </Inline>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </SettingsSection>
  )
}
