// 配置两种记忆的提供方，并按需打开本机用户的记忆时间线。
import { type ReactElement, useEffect, useRef, useState } from 'react'
import type { MemoryProviderId } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'

import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { useI18n } from '@/i18n/core/I18nContext'

import { MemoryPanel } from './MemoryPanel'
import { useMemorySettings } from './useMemorySettings'

import styles from '@/styles/features/MemorySettingsSection.module.css'

const cx = StyleUtils.bindCx(styles)
const ProviderRows = [
  {
    key: 'userProvider',
    title: 'people.memorySettings.userProvider',
    hint: 'people.memorySettings.userProviderHint',
  },
  {
    key: 'provider',
    title: 'people.memorySettings.provider',
    hint: 'people.memorySettings.providerHint',
  },
] as const

export function MemorySettingsSection(): ReactElement {
  const { t } = useI18n()
  const memory = useMemorySettings()
  const [showMyMemory, setShowMyMemory] = useState(false)
  const [apiKeyDraft, setApiKeyDraft] = useState(memory.apiKey)
  const [savingApiKey, setSavingApiKey] = useState(false)
  const apiKeyPending = useRef(false)

  useEffect(() => {
    setApiKeyDraft(memory.apiKey)
  }, [memory.apiKey])

  const saveApiKey = async (): Promise<void> => {
    if (apiKeyPending.current) return
    apiKeyPending.current = true
    setSavingApiKey(true)
    try {
      await memory.saveApiKey(apiKeyDraft)
    } finally {
      apiKeyPending.current = false
      setSavingApiKey(false)
    }
  }

  const configBusy = !memory.configStatus.isReady || memory.configStatus.isSaving
  return (
    <SettingsSection
      title={t('settings.memoryTitle')}
      description={t('people.memorySettings.description')}
    >
      <SettingsCard data-tour-id="memory-settings-options">
        <AppConfigStatus status={memory.configStatus} />
        <SettingsRow
          title={t('people.memorySettings.enabled')}
          description={t('people.memorySettings.enabledHint')}
        >
          <Switch
            size="sm"
            checked={memory.enabled}
            disabled={configBusy}
            aria-label={t('people.memorySettings.enabled')}
            onCheckedChange={memory.setEnabled}
          />
        </SettingsRow>
        {ProviderRows.map(({ key, title, hint }) => (
          <SettingsRow key={key} title={t(title)} description={t(hint)}>
            <label htmlFor={`memory-${key}`} className={cx('controlLabel')}>
              {t(title)}
            </label>
            <Select<MemoryProviderId>
              id={`memory-${key}`}
              value={memory[key]}
              disabled={configBusy}
              onChange={(provider) => memory.setProvider(key, provider)}
              options={[
                { value: 'local', label: t('people.memorySettings.local') },
                { value: 'mem0', label: t('people.memorySettings.mem0') },
              ]}
            />
          </SettingsRow>
        ))}
        {(memory.provider === 'mem0' || memory.userProvider === 'mem0') && (
          <SettingsRow
            title={t('people.memorySettings.apiKey')}
            description={t('people.memorySettings.apiKeyHint')}
            control="block"
          >
            <div className={cx('apiKeyControl')}>
              <Input
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label={t('people.memorySettings.apiKey')}
                value={apiKeyDraft}
                disabled={configBusy || savingApiKey}
                onChange={(event) => setApiKeyDraft(event.currentTarget.value)}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={configBusy || savingApiKey || apiKeyDraft.trim() === memory.apiKey}
                onClick={() => void saveApiKey()}
              >
                {t('common.save')}
              </Button>
            </div>
          </SettingsRow>
        )}
        <SettingsRow title={t('people.memorySettings.myMemory')}>
          <Button
            size="sm"
            variant="outline"
            aria-expanded={showMyMemory}
            disabled={configBusy}
            onClick={() => setShowMyMemory((visible) => !visible)}
          >
            {t(showMyMemory ? 'people.memorySettings.hideMyMemory' : 'people.memory.view')}
          </Button>
        </SettingsRow>
      </SettingsCard>
      {showMyMemory && (
        <SettingsCard>
          <MemoryPanel personId={null} title={t('people.memorySettings.myMemory')} />
        </SettingsCard>
      )}
    </SettingsSection>
  )
}
