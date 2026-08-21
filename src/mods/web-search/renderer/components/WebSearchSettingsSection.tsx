import { type ReactElement, useCallback, useEffect, useState } from 'react'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { NumberInput } from '@velaros-ai/ui/primitives/forms/NumberInput'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from '@velaros-ai/ui/product/layout/Settings'

import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  type WebSearchDepth,
  type WebSearchProviderMode,
  WebSearchSettingKeys,
} from '../../contracts'
import { WebSearchModId } from '../../identity'

interface WebSearchSettingsForm {
  provider: WebSearchProviderMode
  providerId: string
  baseUrl: string
  searchDepth: WebSearchDepth
  maxResults: number
  includeAnswer: boolean
  requestTimeoutMs: number
}

const DefaultForm: WebSearchSettingsForm = {
  provider: 'provider-script',
  providerId: '',
  baseUrl: 'https://api.tavily.com',
  searchDepth: 'auto',
  maxResults: 5,
  includeAnswer: true,
  requestTimeoutMs: 15_000,
}

function readString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function hydrateForm(values: Readonly<Record<string, unknown>>): WebSearchSettingsForm {
  const provider = readString(values[WebSearchSettingKeys.provider], DefaultForm.provider)
  const depth = readString(values[WebSearchSettingKeys.searchDepth], DefaultForm.searchDepth)
  return {
    provider: provider === 'tavily' ? 'tavily' : 'provider-script',
    providerId: readString(values[WebSearchSettingKeys.providerId], DefaultForm.providerId),
    baseUrl: readString(values[WebSearchSettingKeys.baseUrl], DefaultForm.baseUrl),
    searchDepth: depth === 'basic' || depth === 'advanced' ? depth : 'auto',
    maxResults: Math.min(
      8,
      Math.max(1, Math.round(readNumber(values[WebSearchSettingKeys.maxResults], 5)))
    ),
    includeAnswer: values[WebSearchSettingKeys.includeAnswer] !== false,
    requestTimeoutMs: Math.min(
      60_000,
      Math.max(1_000, Math.round(readNumber(values[WebSearchSettingKeys.requestTimeoutMs], 15_000)))
    ),
  }
}

export function WebSearchSettingsSection(): ReactElement {
  const { t } = useI18n()
  const [form, setForm] = useState(DefaultForm)
  const [apiKey, setApiKey] = useState('')
  const [credentialConfigured, setCredentialConfigured] = useState(false)
  const [encryptionAvailable, setEncryptionAvailable] = useState(true)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<Nullable<{ tone: 'success' | 'danger'; text: string }>>(null)

  const load = useCallback(async (): Promise<void> => {
    const [settingsResult, credentialResult] = await Promise.all([
      rendererIpc.settings.getModSettings(),
      rendererIpc.settings.getWebSearchCredentialStatus(),
    ])
    if (!settingsResult.ok) {
      setStatus({ tone: 'danger', text: settingsResult.error.message })
      return
    }
    setForm(hydrateForm(settingsResult.data[WebSearchModId] ?? {}))
    if (!credentialResult.ok) {
      setStatus({ tone: 'danger', text: credentialResult.error.message })
      return
    }
    setCredentialConfigured(credentialResult.data.configured)
    setEncryptionAvailable(credentialResult.data.encryptionAvailable)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (): Promise<void> => {
    setSaving(true)
    setStatus(null)
    try {
      const settingsResult = await rendererIpc.settings.patchModSettings({
        modId: WebSearchModId,
        values: {
          [WebSearchSettingKeys.provider]: form.provider,
          [WebSearchSettingKeys.providerId]: form.providerId.trim(),
          [WebSearchSettingKeys.baseUrl]: form.baseUrl.trim(),
          [WebSearchSettingKeys.searchDepth]: form.searchDepth,
          [WebSearchSettingKeys.maxResults]: form.maxResults,
          [WebSearchSettingKeys.includeAnswer]: form.includeAnswer,
          [WebSearchSettingKeys.requestTimeoutMs]: form.requestTimeoutMs,
        },
      })
      if (!settingsResult.ok) {
        setStatus({ tone: 'danger', text: settingsResult.error.message })
        return
      }
      if (apiKey.trim()) {
        const credentialResult = await rendererIpc.settings.setWebSearchApiKey({ apiKey })
        if (!credentialResult.ok) {
          setStatus({ tone: 'danger', text: credentialResult.error.message })
          return
        }
        setApiKey('')
        setCredentialConfigured(true)
      }
      setStatus({ tone: 'success', text: t('settings.webSearchSaved') })
    } catch (error) {
      setStatus({ tone: 'danger', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setSaving(false)
    }
  }

  const clearCredential = async (): Promise<void> => {
    setSaving(true)
    const result = await rendererIpc.settings.setWebSearchApiKey({ apiKey: '' })
    setSaving(false)
    if (!result.ok) {
      setStatus({ tone: 'danger', text: result.error.message })
      return
    }
    setApiKey('')
    setCredentialConfigured(false)
    setStatus({ tone: 'success', text: t('settings.webSearchApiKeyCleared') })
  }

  return (
    <SettingsSection
      title={t('settings.webSearchTitle')}
      description={t('settings.webSearchDescription')}
      titleAddon={status ? <SettingsStatus tone={status.tone}>{status.text}</SettingsStatus> : null}
    >
      <SettingsCard>
        <SettingsRow
          title={t('settings.webSearchProviderTitle')}
          description={t('settings.webSearchProviderDescription')}
        >
          <Select<WebSearchProviderMode>
            value={form.provider}
            options={[
              { value: 'provider-script', label: 'Provider Script' },
              { value: 'tavily', label: 'Tavily API' },
            ]}
            onChange={(provider) => setForm((current) => ({ ...current, provider }))}
          />
        </SettingsRow>

        {form.provider === 'provider-script' ? (
          <SettingsRow
            title="Provider ID"
            description={t('settings.webSearchProviderIdDescription')}
            control="lg"
          >
            <Input
              value={form.providerId}
              placeholder={t('settings.webSearchProviderIdPlaceholder')}
              onChange={(event) =>
                setForm((current) => ({ ...current, providerId: event.target.value }))
              }
            />
          </SettingsRow>
        ) : (
          <>
            <SettingsRow
              title={t('settings.webSearchEndpointTitle')}
              description={t('settings.webSearchEndpointDescription')}
              control="lg"
            >
              <Input
                value={form.baseUrl}
                placeholder="https://api.tavily.com"
                onChange={(event) =>
                  setForm((current) => ({ ...current, baseUrl: event.target.value }))
                }
              />
            </SettingsRow>
            <SettingsRow
              title="API key"
              description={
                credentialConfigured
                  ? t('settings.webSearchApiKeyConfiguredDescription')
                  : t('settings.webSearchApiKeyDescription')
              }
              action={
                credentialConfigured ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => void clearCredential()}
                  >
                    {t('settings.webSearchClearAction')}
                  </Button>
                ) : null
              }
              control="lg"
            >
              <Input
                type="password"
                value={apiKey}
                autoComplete="off"
                disabled={!encryptionAvailable}
                placeholder={
                  encryptionAvailable
                    ? credentialConfigured
                      ? t('settings.webSearchApiKeyConfiguredPlaceholder')
                      : t('settings.webSearchApiKeyPlaceholder')
                    : t('settings.webSearchSecureStorageUnavailable')
                }
                onChange={(event) => setApiKey(event.target.value)}
              />
            </SettingsRow>
          </>
        )}

        <SettingsRow
          title={t('settings.webSearchDepthTitle')}
          description={t('settings.webSearchDepthDescription')}
        >
          <Select<WebSearchDepth>
            value={form.searchDepth}
            options={[
              { value: 'auto', label: t('settings.webSearchDepthAuto') },
              { value: 'basic', label: 'Basic' },
              { value: 'advanced', label: 'Advanced' },
            ]}
            onChange={(searchDepth) => setForm((current) => ({ ...current, searchDepth }))}
          />
        </SettingsRow>
        <SettingsRow
          title={t('settings.webSearchMaxResultsTitle')}
          description={t('settings.webSearchMaxResultsDescription')}
        >
          <NumberInput
            value={form.maxResults}
            min={1}
            max={8}
            onChange={(maxResults) => setForm((current) => ({ ...current, maxResults }))}
          />
        </SettingsRow>
        <SettingsRow
          title={t('settings.webSearchTimeoutTitle')}
          description={t('settings.webSearchTimeoutDescription')}
        >
          <NumberInput
            value={form.requestTimeoutMs}
            min={1_000}
            max={60_000}
            step={1_000}
            onChange={(requestTimeoutMs) =>
              setForm((current) => ({ ...current, requestTimeoutMs }))
            }
          />
        </SettingsRow>
        <SettingsRow
          title={t('settings.webSearchIncludeAnswerTitle')}
          description={t('settings.webSearchIncludeAnswerDescription')}
        >
          <Switch
            checked={form.includeAnswer}
            onCheckedChange={(includeAnswer) =>
              setForm((current) => ({ ...current, includeAnswer }))
            }
          />
        </SettingsRow>
        <SettingsRow
          title={t('settings.webSearchSaveTitle')}
          description={t('settings.webSearchSaveDescription')}
        >
          <Button size="sm" disabled={saving} onClick={() => void save()}>
            {saving ? t('settings.webSearchSavingAction') : t('settings.webSearchSaveAction')}
          </Button>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
