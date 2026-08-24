import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { NumberInput } from '@velaros-ai/ui/primitives/forms/NumberInput'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from '@velaros-ai/ui/product/layout/Settings'

import type {
  ImageGenerationProviderId,
  MediaGenerationKind,
  MediaGenerationProviderId,
  VideoGenerationProviderId,
} from '@velaros/ipc'

import { useTimerScope } from '@hooks/generic'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { ImageGenerationAspectRatiosByProvider } from '../../contracts'

type VideoDurationSeconds = 4 | 5 | 6 | 8 | 10

interface MediaSettingsForm {
  provider: MediaGenerationProviderId
  aspectRatio: string
  quality: 'standard' | 'high'
  durationSeconds: VideoDurationSeconds
  resolution: '720p' | '1080p'
  requestTimeoutMs: number
}

interface MediaGenerationSettingsSectionProps {
  readonly kind: MediaGenerationKind
  readonly modId: string
  readonly providerLabels: Readonly<Record<string, string>>
  readonly settingKeys: Readonly<Record<string, string>>
}

const ImageDefaults: MediaSettingsForm = {
  provider: 'openai',
  aspectRatio: '1:1',
  quality: 'standard',
  durationSeconds: 8,
  resolution: '720p',
  requestTimeoutMs: 180_000,
}

const VideoDefaults: MediaSettingsForm = {
  provider: 'google',
  aspectRatio: '16:9',
  quality: 'standard',
  durationSeconds: 8,
  resolution: '720p',
  requestTimeoutMs: 600_000,
}

function readString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback
}

function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function readErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function normalizeVideoDuration(
  provider: MediaGenerationProviderId,
  resolution: MediaSettingsForm['resolution'],
  value: number
): VideoDurationSeconds {
  if (provider === 'google') {
    if (resolution === '1080p') return 8
    if (value <= 4) return 4
    if (value <= 6) return 6
    return 8
  }
  return value >= 10 ? 10 : 5
}

function hydrateForm(
  kind: MediaGenerationKind,
  values: Readonly<Record<string, unknown>>,
  providers: readonly string[],
  keys: Readonly<Record<string, string>>
): MediaSettingsForm {
  const defaults = kind === 'image' ? ImageDefaults : VideoDefaults
  const providerValue = readString(values[keys.provider!], defaults.provider)
  const provider = providers.includes(providerValue)
    ? (providerValue as MediaGenerationProviderId)
    : defaults.provider
  const ratioValue = readString(values[keys.aspectRatio!], defaults.aspectRatio)
  const qualityValue = readString(values[keys.quality!], defaults.quality)
  const durationValue = Math.round(
    readNumber(values[keys.durationSeconds!], defaults.durationSeconds)
  )
  const resolutionValue = readString(values[keys.resolution!], defaults.resolution)
  const resolution = resolutionValue === '1080p' ? '1080p' : '720p'
  const supportedImageRatios =
    kind === 'image'
      ? ImageGenerationAspectRatiosByProvider[provider as ImageGenerationProviderId]
      : []
  return {
    provider,
    aspectRatio:
      kind === 'image'
        ? (supportedImageRatios as readonly string[]).includes(ratioValue)
          ? ratioValue
          : '1:1'
        : ratioValue === '9:16'
          ? '9:16'
          : '16:9',
    quality: qualityValue === 'high' ? 'high' : 'standard',
    durationSeconds: normalizeVideoDuration(provider, resolution, durationValue),
    resolution,
    requestTimeoutMs:
      kind === 'image'
        ? Math.min(600_000, Math.max(30_000, readNumber(values[keys.requestTimeoutMs!], 180_000)))
        : Math.min(
            1_200_000,
            Math.max(60_000, readNumber(values[keys.requestTimeoutMs!], 600_000))
          ),
  }
}

export function MediaGenerationSettingsSection({
  kind,
  modId,
  providerLabels,
  settingKeys,
}: MediaGenerationSettingsSectionProps): ReactElement {
  const { t } = useI18n()
  const defaults = kind === 'image' ? ImageDefaults : VideoDefaults
  const providers = useMemo(() => Object.keys(providerLabels), [providerLabels])
  const [form, setForm] = useState<MediaSettingsForm>(defaults)
  const [apiKey, setApiKey] = useState('')
  const [configuredProviders, setConfiguredProviders] = useState<
    readonly MediaGenerationProviderId[]
  >([])
  const [encryptionAvailable, setEncryptionAvailable] = useState(true)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<
    Nullable<{ tone: 'info' | 'success' | 'danger'; text: string }>
  >(null)
  const hydratedRef = useRef(false)
  const formRevisionRef = useRef(0)
  const keyRevisionRef = useRef(0)
  const lastSavedRef = useRef(JSON.stringify(defaults))
  const saveQueueRef = useRef(Promise.resolve())
  const timers = useTimerScope(`MediaGenerationSettingsSection.${kind}`)

  const load = useCallback(async (): Promise<void> => {
    const [settingsResult, credentialResult] = await Promise.all([
      rendererIpc.settings.getModSettings(),
      rendererIpc.settings.getMediaGenerationCredentialStatus({ kind }),
    ])
    if (!settingsResult.ok) {
      setStatus({ tone: 'danger', text: settingsResult.error.message })
      return
    }
    const next = hydrateForm(
      kind,
      settingsResult.data[modId] ?? {},
      providers,
      settingKeys
    )
    setForm(next)
    lastSavedRef.current = JSON.stringify(next)
    if (!credentialResult.ok) {
      setStatus({ tone: 'danger', text: credentialResult.error.message })
      hydratedRef.current = true
      return
    }
    setConfiguredProviders(credentialResult.data.configuredProviders)
    setEncryptionAvailable(credentialResult.data.encryptionAvailable)
    hydratedRef.current = true
  }, [kind, modId, providers, settingKeys])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const signature = JSON.stringify(form)
    const revision = ++formRevisionRef.current
    if (!hydratedRef.current || signature === lastSavedRef.current) return
    const lease = timers.after(450, () => {
      setSaving(true)
      setStatus({ tone: 'info', text: t('settings.mediaGenerationAutoSaving') })
      saveQueueRef.current = saveQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            const values: Record<string, string | number> = {
              [settingKeys.provider!]: form.provider,
              [settingKeys.aspectRatio!]: form.aspectRatio,
              [settingKeys.requestTimeoutMs!]: Math.round(form.requestTimeoutMs),
            }
            if (kind === 'image') values[settingKeys.quality!] = form.quality
            else {
              values[settingKeys.durationSeconds!] = form.durationSeconds
              values[settingKeys.resolution!] = form.resolution
            }
            const result = await rendererIpc.settings.patchModSettings({ modId, values })
            if (!result.ok) {
              if (revision === formRevisionRef.current)
                setStatus({ tone: 'danger', text: result.error.message })
            } else {
              lastSavedRef.current = signature
              if (revision === formRevisionRef.current)
                setStatus({ tone: 'success', text: t('settings.mediaGenerationAutoSaved') })
            }
          } catch (error) {
            if (revision === formRevisionRef.current)
              setStatus({ tone: 'danger', text: readErrorMessage(error) })
          } finally {
            setSaving(false)
          }
        })
    })
    return () => {
      lease.cancel()
    }
  }, [form, kind, modId, settingKeys, t, timers])

  useEffect(() => {
    const trimmed = apiKey.trim()
    const provider = form.provider
    const revision = ++keyRevisionRef.current
    if (!hydratedRef.current || !trimmed) return
    const lease = timers.after(700, () => {
      setSaving(true)
      setStatus({ tone: 'info', text: t('settings.mediaGenerationAutoSaving') })
      saveQueueRef.current = saveQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            const result = await rendererIpc.settings.setMediaGenerationApiKey({
              kind,
              provider,
              apiKey: trimmed,
            })
            if (!result.ok) {
              if (revision === keyRevisionRef.current)
                setStatus({ tone: 'danger', text: result.error.message })
            } else {
              setConfiguredProviders((current) =>
                current.includes(provider) ? current : [...current, provider]
              )
              setApiKey((current) => (current.trim() === trimmed ? '' : current))
              if (revision === keyRevisionRef.current)
                setStatus({ tone: 'success', text: t('settings.mediaGenerationApiKeySaved') })
            }
          } catch (error) {
            if (revision === keyRevisionRef.current)
              setStatus({ tone: 'danger', text: readErrorMessage(error) })
          } finally {
            setSaving(false)
          }
        })
    })
    return () => {
      lease.cancel()
    }
  }, [apiKey, form.provider, kind, t, timers])

  const clearCredential = async (): Promise<void> => {
    const provider = form.provider
    setSaving(true)
    try {
      const result = await rendererIpc.settings.setMediaGenerationApiKey({
        kind,
        provider,
        apiKey: '',
      })
      if (!result.ok) {
        setStatus({ tone: 'danger', text: result.error.message })
        return
      }
      setApiKey('')
      setConfiguredProviders((current) => current.filter((item) => item !== provider))
      setStatus({ tone: 'success', text: t('settings.mediaGenerationApiKeyCleared') })
    } catch (error) {
      setStatus({ tone: 'danger', text: readErrorMessage(error) })
    } finally {
      setSaving(false)
    }
  }

  const configured = configuredProviders.includes(form.provider)
  const imageAspectRatios =
    kind === 'image'
      ? ImageGenerationAspectRatiosByProvider[form.provider as ImageGenerationProviderId]
      : []
  const title =
    kind === 'image' ? t('settings.imageGenerationTitle') : t('settings.videoGenerationTitle')
  const description =
    kind === 'image'
      ? t('settings.imageGenerationDescription')
      : t('settings.videoGenerationDescription')

  return (
    <SettingsSection
      title={title}
      description={description}
      titleAddon={status ? <SettingsStatus tone={status.tone}>{status.text}</SettingsStatus> : null}
    >
      <SettingsCard>
        <SettingsRow
          title={t('settings.mediaGenerationProviderTitle')}
          description={t('settings.mediaGenerationProviderDescription')}
        >
          <Select<MediaGenerationProviderId>
            value={form.provider}
            options={providers.map((value) => ({
              value: value as MediaGenerationProviderId,
              label: providerLabels[value]!,
            }))}
            onChange={(provider) => {
              setApiKey('')
              setForm((current) => {
                if (kind === 'image') {
                  const supported =
                    ImageGenerationAspectRatiosByProvider[
                      provider as ImageGenerationProviderId
                    ]
                  return {
                    ...current,
                    provider,
                    aspectRatio: (supported as readonly string[]).includes(current.aspectRatio)
                      ? current.aspectRatio
                      : supported[0],
                  }
                }
                return provider === 'google'
                  ? {
                      ...current,
                      provider,
                      durationSeconds: normalizeVideoDuration(
                        provider,
                        current.resolution,
                        current.durationSeconds
                      ),
                    }
                  : {
                      ...current,
                      provider,
                      durationSeconds: normalizeVideoDuration(
                        provider,
                        '720p',
                        current.durationSeconds
                      ),
                      resolution: '720p',
                    }
              })
            }}
          />
        </SettingsRow>
        <SettingsRow
          title="API key"
          description={
            configured
              ? t('settings.mediaGenerationApiKeyConfigured', {
                  provider: providerLabels[form.provider]!,
                })
              : t('settings.mediaGenerationApiKeyDescription', {
                  provider: providerLabels[form.provider]!,
                })
          }
          action={
            configured ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={saving || !!apiKey.trim()}
                onClick={() => void clearCredential()}
              >
                {t('settings.mediaGenerationClearAction')}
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
                ? configured
                  ? t('settings.mediaGenerationApiKeyConfiguredPlaceholder')
                  : t('settings.mediaGenerationApiKeyPlaceholder', {
                      provider: providerLabels[form.provider]!,
                    })
                : t('settings.mediaGenerationSecureStorageUnavailable')
            }
            onChange={(event) => setApiKey(event.target.value)}
          />
        </SettingsRow>
        <SettingsRow
          title={t('settings.mediaGenerationAspectRatioTitle')}
          description={t('settings.mediaGenerationAspectRatioDescription')}
        >
          <Select<string>
            value={form.aspectRatio}
            options={(kind === 'image' ? imageAspectRatios : ['16:9', '9:16']).map((value) => ({
              value,
              label: value,
            }))}
            onChange={(aspectRatio) => setForm((current) => ({ ...current, aspectRatio }))}
          />
        </SettingsRow>
        {kind === 'image' ? (
          form.provider === 'openai' || form.provider === 'google' ? (
            <SettingsRow
              title={t('settings.imageGenerationQualityTitle')}
              description={t('settings.imageGenerationQualityDescription')}
            >
              <Select<'standard' | 'high'>
                value={form.quality}
                options={[
                  { value: 'standard', label: t('settings.imageGenerationQualityStandard') },
                  { value: 'high', label: t('settings.imageGenerationQualityHigh') },
                ]}
                onChange={(quality) => setForm((current) => ({ ...current, quality }))}
              />
            </SettingsRow>
          ) : null
        ) : (
          <>
            <SettingsRow
              title={t('settings.videoGenerationDurationTitle')}
              description={t('settings.videoGenerationDurationDescription')}
            >
              <Select<string>
                value={String(form.durationSeconds)}
                options={(form.provider === 'google'
                  ? form.resolution === '1080p'
                    ? [8]
                    : [4, 6, 8]
                  : [5, 10]
                ).map((value) => ({
                  value: String(value),
                  label: `${value}s`,
                }))}
                onChange={(durationSeconds) =>
                  setForm((current) => ({
                    ...current,
                    durationSeconds: +durationSeconds as VideoDurationSeconds,
                  }))
                }
              />
            </SettingsRow>
            {form.provider === 'google' && (
              <SettingsRow
                title={t('settings.videoGenerationResolutionTitle')}
                description={t('settings.videoGenerationResolutionDescription')}
              >
                <Select<'720p' | '1080p'>
                  value={form.resolution}
                  options={[
                    { value: '720p', label: '720p' },
                    { value: '1080p', label: '1080p' },
                  ]}
                  onChange={(resolution) =>
                    setForm((current) => ({
                      ...current,
                      resolution,
                      durationSeconds:
                        resolution === '1080p' ? 8 : current.durationSeconds,
                    }))
                  }
                />
              </SettingsRow>
            )}
          </>
        )}
        <SettingsRow
          title={t('settings.mediaGenerationTimeoutTitle')}
          description={t('settings.mediaGenerationTimeoutDescription')}
        >
          <NumberInput
            value={form.requestTimeoutMs}
            min={kind === 'image' ? 30_000 : 60_000}
            max={kind === 'image' ? 600_000 : 1_200_000}
            step={30_000}
            onChange={(requestTimeoutMs) =>
              setForm((current) => ({ ...current, requestTimeoutMs }))
            }
          />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

export type { ImageGenerationProviderId, VideoGenerationProviderId }
