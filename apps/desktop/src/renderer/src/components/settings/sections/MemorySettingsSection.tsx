import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import { useKnowledgeSettings } from '@hooks/settings/useKnowledgeSettings'
import { useMemorySettings } from '@hooks/settings/useMemorySettings'
import { useI18n } from '@/i18n'

import { describeMemoryBackendCapabilities } from './memoryBackendCapabilities.pure'

/**
 * 权威层后端 id。这两个是**产品语义**（记忆内容住在文件里 vs 住在记忆树里），
 * 界面据此换文案；派生索引与第三方后端一律走通用展示，不进这张表。
 */
const FilesBackendId = 'files'
const TreeBackendId = 'tree'

export function MemorySettingsSection(): ReactElement {
  const { t, locale } = useI18n()
  const memory = useMemorySettings()
  const knowledge = useKnowledgeSettings()
  const treeDiagnostics = memory.treeDiagnostics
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
          {/* 采集是全局开关，撤回粒度在会话上——这里把那个入口指出来，否则用户只能整个关掉采集。 */}
          <SettingsRow
            title={t('sidebar.excludeFromMemory')}
            description={t('settings.memoryCaptureExcludeSessionHint')}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t('settings.memoryDiagnosticsTitle')}
        description={t('settings.memoryDiagnosticsDescription')}
      >
        <SettingsCard>
          {/*
            状态读数来自**当前后端自己的 inspect()**，与真实写入/召回同一个源。
            这里曾经读的是记忆树诊断，而权威层出厂已是文件记忆——于是新装机的用户聊了一周，
            打开设置看到「Evidence 0 条 · 树版本 v0」，紧挨着下面写「记忆 37 条」。
          */}
          <SettingsRow
            title={t('settings.memoryRuntimeStatusLabel')}
            description={
              store
                ? t('settings.memoryRuntimeStatusSummary', {
                    items: store.itemCount,
                    pending: store.pendingCount,
                  })
                : t('settings.memoryRuntimeStatusLoading')
            }
          >
            <Inline gap="sm">
              <Button size="sm" variant="outline" disabled={memory.loading} onClick={memory.refresh}>
                {t('settings.memoryRefreshAction')}
              </Button>
              {/* 「现在整理」只在后端真有整理管线时出现：否则每按一次都在整理 0 条。 */}
              {memory.canConsolidate && (
                <Button size="sm" disabled={memory.running} onClick={memory.runNow}>
                  {memory.running
                    ? t('settings.memoryRunInProgress')
                    : t('settings.memoryRunNowAction')}
                </Button>
              )}
            </Inline>
          </SettingsRow>
          {/* 概念/经历/关系/树节点是记忆树的 schema：只有树档在跑时这一行才有意义。 */}
          {!!treeDiagnostics && (
            <SettingsRow
              title={t('settings.memoryTreeStateLabel')}
              description={t('settings.memoryTreeStateHint')}
            >
              <span>
                {t('settings.memoryTreeStateValue', {
                  concepts: treeDiagnostics.conceptCount,
                  episodes: treeDiagnostics.episodeCount,
                  relations: treeDiagnostics.relationCount,
                  nodes: treeDiagnostics.treeNodeCount,
                })}
              </span>
            </SettingsRow>
          )}
        </SettingsCard>
      </SettingsSection>

      {/*
        知识库诊断卡（工作区文档 / 代码索引）。
        它此前完全没有界面入口：三条 IPC 通道零调用者，用户只能在配置文件里看到
        `knowledgeEmbedding` 却找不到任何知识库的痕迹。这一卡只读不写——同步由项目打开
        生命周期和 knowledge:* 工具驱动，设置页不再另开一套手动入口。
      */}
      <SettingsSection
        title={t('settings.knowledgeTitle')}
        description={t('settings.knowledgeDescription')}
      >
        <SettingsCard>
          <SettingsRow
            title={t('settings.knowledgeIndexLabel')}
            description={
              knowledge.diagnostics
                ? t('settings.knowledgeIndexSummary', {
                    documents: knowledge.diagnostics.totalDocuments,
                    pending: knowledge.diagnostics.pendingDocuments,
                    failed: knowledge.diagnostics.failedDocuments,
                  })
                : t('settings.knowledgeIndexLoading')
            }
          >
            <Button
              size="sm"
              variant="outline"
              disabled={knowledge.loading}
              onClick={knowledge.refresh}
            >
              {t('settings.memoryRefreshAction')}
            </Button>
          </SettingsRow>
          <SettingsRow
            title={t('settings.knowledgeLastSyncLabel')}
            description={t('settings.knowledgeLastSyncHint')}
          >
            <span>
              {knowledge.lastSyncedAt === null
                ? t('settings.knowledgeLastSyncNever')
                : t('settings.knowledgeLastSyncValue', {
                    time: new Date(knowledge.lastSyncedAt).toLocaleString(locale),
                    workspaces: knowledge.syncedWorkspaceCount,
                  })}
            </span>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title={t('settings.memoryBackendTitle')}
        description={t('settings.memoryBackendDescription')}
      >
        <SettingsCard>
          {/*
            **不把动词表原样打给用户**。窄端口动词（capture / recall / inspect / archive…）
            是给后端作者看的词；用户读到「erase」会合理认为记忆可以删，而没有任何路径能物理
            删除一条记忆。这里投影成「这个记忆能为你做什么」。
          */}
          <SettingsRow
            title={t('settings.memoryBackendActiveLabel')}
            description={
              store
                ? describeMemoryBackendCapabilities(store.active.verbs)
                    .map((capability) => t(`settings.memoryCapability_${capability}`))
                    .join(' · ')
                : undefined
            }
          >
            <span>
              {store
                ? t('settings.memoryBackendActiveValue', {
                    name: store.active.displayName,
                    id: store.active.id,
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
