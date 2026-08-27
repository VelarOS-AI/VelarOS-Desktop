import {
  DefaultEditorSelectRow,
  SystemPromptAppendField,
} from '@mods/system/renderer/components/business/system'
import { ArrowSquareOutIcon } from '@phosphor-icons/react'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import { SettingsRow } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import { useDefaultEditorSettings, useSystemSettings } from '@hooks/settings/useSystemSettings'

import { PrimaryColorPicker } from './PrimaryColorPicker'

/**
 * 偏好 —— **我想怎么用**。
 *
 * 与「系统」分家的判据：本页每一项都只影响这个人看到/用到的样子（语言、主色、用哪个编辑器
 * 打开文件、给 AI 的长期规则），换台机器也该跟着走；「系统」那边是这台机器怎么跑
 * （浏览器承载方式、常用目录、运行时开关、Git 凭证）。
 * 此前两类挤在同一个 tab 里，一屏之内既有「界面语言」又有「工作区沙箱」，读不出区别。
 */
export function PreferencesSettingsSection(): ReactElement {
  const settings = useSystemSettings()
  const defaultEditor = useDefaultEditorSettings()

  return (
    <SettingsSection title={settings.title}>
      <SettingsCard>
        <SettingsRow title={settings.language.label} description={settings.language.hint}>
          <Select
            size="sm"
            value={settings.language.value}
            options={settings.language.options}
            onChange={settings.language.onChange}
          />
        </SettingsRow>

        <SettingsRow title={settings.primaryColor.label} description={settings.primaryColor.hint}>
          <PrimaryColorPicker
            label={settings.primaryColor.label}
            value={settings.primaryColor.value}
            onChange={settings.primaryColor.onChange}
          />
        </SettingsRow>

        <SettingsRow
          title={settings.browserSearchEngine.label}
          description={settings.browserSearchEngine.hint}
        >
          <Select
            size="sm"
            value={settings.browserSearchEngine.value}
            options={settings.browserSearchEngine.options}
            onChange={settings.browserSearchEngine.onChange}
          />
        </SettingsRow>

        <SettingsRow
          title={settings.productAnalytics.label}
          description={settings.productAnalytics.hint}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <IconButton
              label={settings.productAnalytics.detailsLabel}
              size="icon-sm"
              variant="ghost"
              onClick={settings.productAnalytics.openDetails}
            >
              <ArrowSquareOutIcon size={16} />
            </IconButton>
            <Switch
              checked={settings.productAnalytics.value}
              onCheckedChange={settings.productAnalytics.onChange}
            />
          </div>
        </SettingsRow>

        <DefaultEditorSelectRow
          title={defaultEditor.label}
          description={defaultEditor.hint}
          value={defaultEditor.value}
          options={defaultEditor.options}
          onChange={defaultEditor.onChange}
        />

        <SystemPromptAppendField
          title={settings.systemPromptAppend.label}
          description={settings.systemPromptAppend.hint}
          value={settings.systemPromptAppend.value}
          rows={2}
          placeholder={settings.systemPromptAppend.placeholder}
          onChange={settings.systemPromptAppend.onChange}
        />
      </SettingsCard>
    </SettingsSection>
  )
}
