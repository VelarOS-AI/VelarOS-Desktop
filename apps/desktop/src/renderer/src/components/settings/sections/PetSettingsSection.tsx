import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { usePetWindowSettings } from '@hooks/settings/usePetWindowSettings'
import { useI18n } from '@/i18n'

import { RealtimeAudioSettingsCard } from '../model/RealtimeAudioSettingsCard'

/**
 * 哈基米（桌宠）——**一个产品，一个 tab**。
 *
 * 它的设置此前散在两处：常驻/主动陪伴那一组埋在「系统」页的中段，实时语音单独挂在
 * 「AI 模型」页。用户要调它得先猜是哪一类设置。这里按它自己的三件事分组：
 * 在不在桌面上（桌宠）、什么时候主动说话（主动陪伴）、说话用什么嗓子（实时语音）。
 *
 * 分区标题刻意不叫「哈基米」——那是 tab 名，再写一遍等于占一行说废话。
 *
 * **本分区不自己判可用性**：哈基米要保持随时可卸载，所以「装了才有这个 tab」由注册层决定
 * （见 `materializeRemovableFeatureContributions`）。分区内部再判一次门，就会在能力不在时
 * 留下一个空 tab——那正是「内置」的样子。
 */
export function PetSettingsSection(): ReactElement {
  const { t } = useI18n()
  const petSettings = usePetWindowSettings()
  const proactiveCompanion = useAppConfig().proactiveCompanion

  return (
    <SettingsSection title={t('settings.petGroupPresenceTitle')}>
      <SettingsCard>
        <SettingsRow title={t('settings.petLabel')} description={t('settings.petHint')}>
          <Switch size="sm" checked={petSettings.enabled} onCheckedChange={petSettings.onToggle} />
        </SettingsRow>
      </SettingsCard>

      <SettingsSection title={t('settings.petGroupCompanionTitle')}>
        <SettingsCard>
          <SettingsRow
            title={t('settings.petProactiveLabel')}
            description={t('settings.petProactiveHint')}
          >
            <Switch
              size="sm"
              checked={proactiveCompanion.config.enabled}
              onCheckedChange={(enabled) => void proactiveCompanion.setConfig({ enabled })}
            />
          </SettingsRow>

          <SettingsRow
            title={t('settings.petProactiveVoiceLabel')}
            description={t('settings.petProactiveVoiceHint')}
          >
            <Switch
              size="sm"
              checked={proactiveCompanion.config.voiceEnabled}
              disabled={!proactiveCompanion.config.enabled}
              onCheckedChange={(voiceEnabled) => void proactiveCompanion.setConfig({ voiceEnabled })}
            />
          </SettingsRow>

          <SettingsRow
            title={t('settings.petProactiveMemoryLabel')}
            description={t('settings.petProactiveMemoryHint')}
          >
            <Switch
              size="sm"
              checked={proactiveCompanion.config.observeMemory}
              disabled={!proactiveCompanion.config.enabled}
              onCheckedChange={(observeMemory) =>
                void proactiveCompanion.setConfig({ observeMemory })
              }
            />
          </SettingsRow>

          <SettingsRow
            title={t('settings.petProactiveQuietHoursLabel')}
            description={t('settings.petProactiveQuietHoursHint')}
          >
            {/* 开关恒在最右，与其它行的开关对齐；小时数排在它左边。 */}
            <div className="flex items-center gap-2">
              <Input
                className="w-16"
                size="sm"
                type="number"
                min={0}
                max={23}
                aria-label={t('settings.petProactiveQuietHoursStart')}
                value={proactiveCompanion.config.quietHoursStart}
                disabled={!proactiveCompanion.config.enabled}
                onChange={(event) =>
                  void proactiveCompanion.setConfig({
                    quietHoursStart: Math.min(23, Math.max(0, +event.target.value)),
                  })
                }
              />
              <span aria-hidden>–</span>
              <Input
                className="w-16"
                size="sm"
                type="number"
                min={0}
                max={23}
                aria-label={t('settings.petProactiveQuietHoursEnd')}
                value={proactiveCompanion.config.quietHoursEnd}
                disabled={!proactiveCompanion.config.enabled}
                onChange={(event) =>
                  void proactiveCompanion.setConfig({
                    quietHoursEnd: Math.min(23, Math.max(0, +event.target.value)),
                  })
                }
              />
              <Switch
                size="sm"
                checked={proactiveCompanion.config.quietHoursEnabled}
                disabled={!proactiveCompanion.config.enabled}
                onCheckedChange={(quietHoursEnabled) =>
                  void proactiveCompanion.setConfig({ quietHoursEnabled })
                }
              />
            </div>
          </SettingsRow>

          <SettingsRow
            title={t('settings.petProactiveDailyBudgetLabel')}
            description={t('settings.petProactiveDailyBudgetHint')}
          >
            <Input
              className="w-20"
              size="sm"
              type="number"
              min={0}
              max={24}
              value={proactiveCompanion.config.dailyInterruptionLimit}
              disabled={!proactiveCompanion.config.enabled}
              onChange={(event) =>
                void proactiveCompanion.setConfig({
                  dailyInterruptionLimit: Math.min(24, Math.max(0, +event.target.value)),
                })
              }
            />
          </SettingsRow>

          <SettingsRow
            title={t('settings.petProactiveCooldownLabel')}
            description={t('settings.petProactiveCooldownHint')}
          >
            <div className="flex items-center gap-2">
              <Input
                className="w-20"
                size="sm"
                type="number"
                min={1}
                max={1440}
                aria-label={t('settings.petProactiveGlobalCooldown')}
                value={proactiveCompanion.config.globalCooldownMinutes}
                disabled={!proactiveCompanion.config.enabled}
                onChange={(event) =>
                  void proactiveCompanion.setConfig({
                    globalCooldownMinutes: Math.min(1440, Math.max(1, +event.target.value)),
                  })
                }
              />
              <span>/</span>
              <Input
                className="w-20"
                size="sm"
                type="number"
                min={1}
                max={10080}
                aria-label={t('settings.petProactiveTopicCooldown')}
                value={proactiveCompanion.config.topicCooldownMinutes}
                disabled={!proactiveCompanion.config.enabled}
                onChange={(event) =>
                  void proactiveCompanion.setConfig({
                    topicCooldownMinutes: Math.min(10080, Math.max(1, +event.target.value)),
                  })
                }
              />
            </div>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      {/* 实时语音是哈基米的嗓子，不是「AI 模型」配置的一部分——它此前挂在模型页最下面。 */}
      <RealtimeAudioSettingsCard />
    </SettingsSection>
  )
}
