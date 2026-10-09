import type { ReactElement } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'

import { useI18n } from '@/i18n/core/I18nContext'

import { usePluginSettings } from './usePluginSettings'

/** 插件管理完整能力包；内部 Skill 在聊天选择器中使用。 */
export function PluginSettingsSection(): ReactElement {
  const { t } = useI18n()
  const model = usePluginSettings()
  return (
    <SettingsSection
      title={t('settings.tabPlugins')}
      description={t('settings.pluginsDescription')}
    >
      {model.plugins.map((plugin) => (
        <SettingsCard key={plugin.id}>
          <SettingsRow
            title={`${plugin.name} · ${plugin.installedVersion ?? plugin.version}`}
            description={plugin.description}
          >
            {plugin.installedVersion && (
              <>
                <Switch
                  size="sm"
                  checked={plugin.enabled}
                  disabled={model.busy}
                  onCheckedChange={(enabled) => model.enable(plugin.id, enabled)}
                  aria-label={t('settings.pluginEnabled')}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={model.busy}
                  onClick={() => model.remove(plugin.id)}
                >
                  {t('settings.pluginRemove')}
                </Button>
              </>
            )}
            {(!plugin.installedVersion || plugin.installedVersion !== plugin.version) && (
              <Button size="sm" disabled={model.busy} onClick={() => model.install(plugin.id)}>
                {t(model.installation ? 'settings.pluginInstalling' : 'settings.pluginInstall')}
              </Button>
            )}
          </SettingsRow>
        </SettingsCard>
      ))}
      {model.installation && (
        <Button size="sm" variant="outline" onClick={() => void model.cancel()}>
          {t('common.cancel')}
        </Button>
      )}
    </SettingsSection>
  )
}
