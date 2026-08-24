import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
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

import { useTimerScope } from '@hooks/generic'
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
  searchDepth: WebSearchDepth
  maxResults: number
  includeAnswer: boolean
  requestTimeoutMs: number
}

const ProviderLabels = Object.freeze({
  tavily: 'Tavily',
  exa: 'Exa',
  brave: 'Brave Search',
  firecrawl: 'Firecrawl',
} satisfies Record<WebSearchProviderMode, string>)

const DefaultForm: WebSearchSettingsForm = {
  provider: 'tavily',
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

function isWebSearchProvider(value: string): value is WebSearchProviderMode {
  return value === 'tavily' || value === 'exa' || value === 'brave' || value === 'firecrawl'
}

function hydrateForm(values: Readonly<Record<string, unknown>>): WebSearchSettingsForm {
  const providerValue = readString(values[WebSearchSettingKeys.provider], DefaultForm.provider)
  const depth = readString(values[WebSearchSettingKeys.searchDepth], DefaultForm.searchDepth)
  return {
    provider: isWebSearchProvider(providerValue) ? providerValue : DefaultForm.provider,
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

function serializeForm(form: WebSearchSettingsForm): string {
  return JSON.stringify(form)
}

export function WebSearchSettingsSection(): ReactElement {
  const { t } = useI18n()
  const [form, setForm] = useState(DefaultForm)
  const [apiKey, setApiKey] = useState('')
  const [configuredProviders, setConfiguredProviders] = useState<
    readonly WebSearchProviderMode[]
  >([])
  const [encryptionAvailable, setEncryptionAvailable] = useState(true)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<
    Nullable<{ tone: 'info' | 'success' | 'danger'; text: string }>
  >(null)
  const hydratedRef = useRef(false)
  const mountedRef = useRef(true)
  const lastSavedFormRef = useRef(serializeForm(DefaultForm))
  const settingsRevisionRef = useRef(0)
  const credentialRevisionRef = useRef(0)
  const pendingSaveCountRef = useRef(0)
  const saveQueueRef = useRef(Promise.resolve())
  const timers = useTimerScope('WebSearchSettingsSection')

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const beginSaving = useCallback(() => {
    pendingSaveCountRef.current += 1
    if (mountedRef.current) setSaving(true)
  }, [])

  const finishSaving = useCallback(() => {
    pendingSaveCountRef.current = Math.max(0, pendingSaveCountRef.current - 1)
    if (mountedRef.current) setSaving(pendingSaveCountRef.current > 0)
  }, [])

  const load = useCallback(async (): Promise<void> => {
    const [settingsResult, credentialResult] = await Promise.all([
      rendererIpc.settings.getModSettings(),
      rendererIpc.settings.getWebSearchCredentialStatus(),
    ])
    if (!settingsResult.ok) {
      setStatus({ tone: 'danger', text: settingsResult.error.message })
      return
    }
    const nextForm = hydrateForm(settingsResult.data[WebSearchModId] ?? {})
    lastSavedFormRef.current = serializeForm(nextForm)
    setForm(nextForm)
    if (!credentialResult.ok) {
      setStatus({ tone: 'danger', text: credentialResult.error.message })
      hydratedRef.current = true
      return
    }
    setConfiguredProviders(credentialResult.data.configuredProviders)
    setEncryptionAvailable(credentialResult.data.encryptionAvailable)
    hydratedRef.current = true
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  /** 普通参数 450ms 防抖，并串行写入，保证较慢的旧请求不会覆盖较新的值。 */
  useEffect(() => {
    const signature = serializeForm(form)
    const revision = ++settingsRevisionRef.current
    if (!hydratedRef.current) return
    // 若另一次写已在途，即便当前值等于上次落盘值，也要排到旧写之后把最终 UI 值写回。
    if (signature === lastSavedFormRef.current && pendingSaveCountRef.current === 0) return
    const lease = timers.after(450, () => {
      beginSaving()
      if (mountedRef.current)
        setStatus({ tone: 'info', text: t('settings.webSearchAutoSaving') })
      saveQueueRef.current = saveQueueRef.current.then(async () => {
        try {
          const result = await rendererIpc.settings.patchModSettings({
            modId: WebSearchModId,
            values: {
              [WebSearchSettingKeys.provider]: form.provider,
              [WebSearchSettingKeys.searchDepth]: form.searchDepth,
              [WebSearchSettingKeys.maxResults]: form.maxResults,
              [WebSearchSettingKeys.includeAnswer]: form.includeAnswer,
              [WebSearchSettingKeys.requestTimeoutMs]: form.requestTimeoutMs,
            },
          })
          if (!result.ok) {
            if (mountedRef.current && revision === settingsRevisionRef.current)
              setStatus({ tone: 'danger', text: result.error.message })
            return
          }
          lastSavedFormRef.current = signature
          if (mountedRef.current && revision === settingsRevisionRef.current)
            setStatus({ tone: 'success', text: t('settings.webSearchAutoSaved') })
        } catch (error) {
          if (mountedRef.current && revision === settingsRevisionRef.current)
            setStatus({
              tone: 'danger',
              text: error instanceof Error ? error.message : String(error),
            })
        } finally {
          finishSaving()
        }
      })
    })
    return () => {
      lease.cancel()
    }
  }, [beginSaving, finishSaving, form, t, timers])

  /** 密钥在停止输入后自动加密保存；每个服务单独占一位，不会相互覆盖。 */
  useEffect(() => {
    const revision = ++credentialRevisionRef.current
    const trimmed = apiKey.trim()
    if (!hydratedRef.current || !trimmed) return
    const provider = form.provider
    const lease = timers.after(700, () => {
      beginSaving()
      if (mountedRef.current)
        setStatus({ tone: 'info', text: t('settings.webSearchAutoSaving') })
      saveQueueRef.current = saveQueueRef.current.then(async () => {
        try {
          const result = await rendererIpc.settings.setWebSearchApiKey({
            provider,
            apiKey: trimmed,
          })
          if (!result.ok) {
            if (mountedRef.current && revision === credentialRevisionRef.current)
              setStatus({ tone: 'danger', text: result.error.message })
            return
          }
          if (mountedRef.current) {
            setConfiguredProviders((current) =>
              current.includes(provider) ? current : [...current, provider]
            )
            setApiKey((current) => (current.trim() === trimmed ? '' : current))
            if (revision === credentialRevisionRef.current)
              setStatus({
                tone: 'success',
                text: t('settings.webSearchApiKeySaved', { provider: ProviderLabels[provider] }),
              })
          }
        } catch (error) {
          if (mountedRef.current && revision === credentialRevisionRef.current)
            setStatus({
              tone: 'danger',
              text: error instanceof Error ? error.message : String(error),
            })
        } finally {
          finishSaving()
        }
      })
    })
    return () => {
      lease.cancel()
    }
  }, [apiKey, beginSaving, finishSaving, form.provider, t, timers])

  const clearCredential = async (): Promise<void> => {
    const provider = form.provider
    beginSaving()
    try {
      const result = await rendererIpc.settings.setWebSearchApiKey({ provider, apiKey: '' })
      if (!result.ok) {
        setStatus({ tone: 'danger', text: result.error.message })
        return
      }
      setApiKey('')
      setConfiguredProviders((current) => current.filter((item) => item !== provider))
      setStatus({
        tone: 'success',
        text: t('settings.webSearchApiKeyCleared', { provider: ProviderLabels[provider] }),
      })
    } catch (error) {
      setStatus({
        tone: 'danger',
        text: error instanceof Error ? error.message : String(error),
      })
    } finally {
      finishSaving()
    }
  }

  const credentialConfigured = configuredProviders.includes(form.provider)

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
            options={Object.entries(ProviderLabels).map(([value, label]) => ({
              value: value as WebSearchProviderMode,
              label,
            }))}
            onChange={(provider) => {
              setApiKey('')
              setForm((current) => ({ ...current, provider }))
            }}
          />
        </SettingsRow>

        <SettingsRow
          title="API key"
          description={
            credentialConfigured
              ? t('settings.webSearchApiKeyConfiguredDescription', {
                  provider: ProviderLabels[form.provider],
                })
              : t('settings.webSearchApiKeyDescription', {
                  provider: ProviderLabels[form.provider],
                })
          }
          action={
            credentialConfigured ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={saving || !!apiKey.trim()}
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
                  : t('settings.webSearchApiKeyPlaceholder', {
                      provider: ProviderLabels[form.provider],
                    })
                : t('settings.webSearchSecureStorageUnavailable')
            }
            onChange={(event) => setApiKey(event.target.value)}
          />
        </SettingsRow>

        {(form.provider === 'tavily' || form.provider === 'exa') && (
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
        )}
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
        {form.provider === 'tavily' && (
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
        )}
      </SettingsCard>
    </SettingsSection>
  )
}
