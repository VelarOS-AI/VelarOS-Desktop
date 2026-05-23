import type { ReactElement } from 'react'

import { Input, NumberInput, Select } from '@velaros/ui-foundation'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros/ui-velar'

import {
  DefaultEditorSelectRow,
  ProjectDiscoveryRootsPanel,
  SystemPromptAppendField,
} from '@components/business/system'
import {
  useDefaultEditorSettings,
  useGitSettings,
  useSystemSettings,
} from '@hooks/settings/useSystemSettings'

export function SystemSettingsSection(): ReactElement {
  const settings = useSystemSettings()
  const defaultEditor = useDefaultEditorSettings()
  const gitSettings = useGitSettings()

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

        <SettingsRow
          title={settings.autoVerification.label}
          description={settings.autoVerification.hint}
        >
          <Select
            size="sm"
            value={settings.autoVerification.value}
            options={settings.autoVerification.options}
            onChange={settings.autoVerification.onChange}
          />
        </SettingsRow>

        <DefaultEditorSelectRow
          title={defaultEditor.label}
          description={defaultEditor.hint}
          value={defaultEditor.value}
          options={defaultEditor.options}
          onChange={defaultEditor.onChange}
        />

        <SettingsRow title={gitSettings.sshKeyPath.label} description={gitSettings.sshKeyPath.hint}>
          <Input
            size="sm"
            value={gitSettings.sshKeyPath.value}
            placeholder={gitSettings.sshKeyPath.placeholder}
            onChange={(event) => gitSettings.sshKeyPath.onChange(event.target.value)}
          />
        </SettingsRow>

        <ProjectDiscoveryRootsPanel {...settings.projectDiscoveryRoots} />

        <SettingsRow
          title={settings.projectDiscoveryDepth.label}
          description={settings.projectDiscoveryDepth.hint}
        >
          <NumberInput
            size="sm"
            min={settings.projectDiscoveryDepth.min}
            max={settings.projectDiscoveryDepth.max}
            value={settings.projectDiscoveryDepth.value}
            onChange={settings.projectDiscoveryDepth.onChange}
          />
        </SettingsRow>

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
