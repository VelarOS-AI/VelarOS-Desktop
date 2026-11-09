// 人员记忆提供方配置、分页浏览与精确来源删除；不展示内部存储路径。
import { type ReactElement, useEffect, useRef, useState } from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise'
import { EyeIcon } from '@phosphor-icons/react/dist/csr/Eye'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import type {
  PersonMemoryProviderId,
  PersonMemoryRecord,
  PersonMemoryRemoveRequest,
} from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from '@velaros-ai/ui/product/layout/Settings'
import { isEmpty, isPresent } from '@velaros-ai/velaros/core'
import type { MemoryType } from '@velaros-ai/velaros/memory/contracts'

import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import type { MessageKey } from '@/i18n/messages/index'

import { useMemorySettings } from './useMemorySettings'

import styles from '@/styles/features/MemorySettingsSection.module.css'

interface MemoryRemoval {
  token: symbol
  request: PersonMemoryRemoveRequest
  personName: string
  provider: PersonMemoryProviderId
  title: string
  submitting: boolean
  issue: Nullable<'not-saved' | 'unknown'>
}

const cx = StyleUtils.bindCx(styles)
const MemoryTypeLabels: Record<MemoryType, MessageKey> = {
  user: 'settings.memoryTypeUser',
  feedback: 'settings.memoryTypeFeedback',
  work: 'settings.memoryTypeWork',
  reference: 'settings.memoryTypeReference',
}

export function MemorySettingsSection(): ReactElement {
  const { t, locale } = useI18n()
  const memory = useMemorySettings()
  const [detail, setDetail] = useState<Nullable<PersonMemoryRecord>>(null)
  const [removal, setRemoval] = useState<Nullable<MemoryRemoval>>(null)
  const [apiKeyDraft, setApiKeyDraft] = useState(memory.apiKey)
  const [savingApiKey, setSavingApiKey] = useState(false)
  const apiKeyPending = useRef(false)

  useEffect(() => {
    setApiKeyDraft(memory.apiKey)
  }, [memory.apiKey])
  useEffect(() => {
    setDetail(null)
  }, [memory.personId, memory.provider])
  useEffect(() => {
    setDetail(null)
    setRemoval(null)
  }, [memory.accountRevision])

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

  const confirmRemoval = async (): Promise<void> => {
    if (!removal || removal.submitting || removal.issue === 'unknown') return
    const target = removal
    setRemoval((current) =>
      current?.token === target.token ? { ...current, submitting: true, issue: null } : current
    )
    const result = await memory.remove(target.request)
    setRemoval((current) => {
      if (current?.token !== target.token) return current
      return result === 'removed' ? null : { ...current, submitting: false, issue: result }
    })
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
        <SettingsRow
          title={t('people.memorySettings.provider')}
          description={t('people.memorySettings.providerHint')}
        >
          <label htmlFor="person-memory-provider" className={cx('controlLabel')}>
            {t('people.memorySettings.provider')}
          </label>
          <Select<PersonMemoryProviderId>
            id="person-memory-provider"
            value={memory.provider}
            disabled={configBusy}
            onChange={memory.setProvider}
            options={[
              { value: 'local', label: t('people.memorySettings.local') },
              { value: 'mem0', label: t('people.memorySettings.mem0') },
            ]}
          />
        </SettingsRow>
        {memory.provider === 'mem0' && (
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
      </SettingsCard>

      <SettingsSection
        title={t('settings.memoryEntriesTitle')}
        titleAddon={
          <IconButton
            size="icon-sm"
            variant="ghost"
            shape="round"
            label={t('common.refresh')}
            disabled={memory.loading || (!memory.personId && !memory.error)}
            onClick={() => void memory.refresh()}
          >
            <ArrowClockwiseIcon size={16} />
          </IconButton>
        }
      >
        <SettingsCard>
          <SettingsRow title={t('people.memorySettings.person')}>
            <label htmlFor="person-memory-person" className={cx('controlLabel')}>
              {t('people.memorySettings.person')}
            </label>
            <Select
              value={memory.personId ?? ''}
              placeholder={t('people.memorySettings.choosePerson')}
              id="person-memory-person"
              disabled={isEmpty(memory.persons)}
              onChange={memory.selectPerson}
              options={memory.persons.map((person) => ({ value: person.id, label: person.name }))}
            />
          </SettingsRow>
        </SettingsCard>
        {memory.error ? (
          <SettingsCard>
            <p role="alert" className={cx('emptyState')}>
              {translateAppErrorMessage(locale, memory.error)}
            </p>
          </SettingsCard>
        ) : (
          memory.skipped && (
            <SettingsCard>
              <p role="alert" className={cx('emptyState')}>
                {t('people.memorySettings.loadFailed')}
              </p>
            </SettingsCard>
          )
        )}
        {memory.loading && <Spin spinning />}
        {!memory.personId ? (
          !memory.loading &&
          !memory.error && (
            <SettingsCard>
              <p className={cx('emptyState')}>{t('people.memorySettings.choosePerson')}</p>
            </SettingsCard>
          )
        ) : (
          <SettingsCard>
            {!memory.loading && !memory.error && !memory.skipped && isEmpty(memory.records) && (
              <p className={cx('emptyState')}>{t('people.memorySettings.empty')}</p>
            )}
            {memory.records.map((entry) => (
              <SettingsRow
                key={`${entry.reference.source}:${entry.reference.id}`}
                title={entry.title}
                description={entry.description}
                action={<SettingsStatus>{t(MemoryTypeLabels[entry.type])}</SettingsStatus>}
              >
                <div className={cx('entryActions')}>
                  <IconButton
                    size="icon-sm"
                    variant="ghost"
                    label={t('settings.memoryShowContent')}
                    onClick={() => setDetail(entry)}
                  >
                    <EyeIcon size={16} />
                  </IconButton>
                  <IconButton
                    size="icon-sm"
                    variant="destructiveGhost"
                    label={t('people.memorySettings.remove')}
                    onClick={() =>
                      setRemoval({
                        token: Symbol('person-memory-removal'),
                        request: { personId: memory.personId!, ...entry.reference },
                        personName: memory.person!.name,
                        provider: memory.provider,
                        title: entry.title,
                        submitting: false,
                        issue: null,
                      })
                    }
                  >
                    <TrashIcon size={16} />
                  </IconButton>
                </div>
              </SettingsRow>
            ))}
            <div className={cx('pagination')}>
              <Button
                size="sm"
                variant="ghost"
                disabled={memory.loading || memory.page === 1}
                onClick={() => memory.setPage(memory.page - 1)}
              >
                {t('people.memorySettings.previousPage')}
              </Button>
              <span aria-live="polite">
                {t('people.memorySettings.page', { page: memory.page })}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={memory.loading || !memory.nextPage}
                onClick={() => {
                  if (memory.nextPage) memory.setPage(memory.nextPage)
                }}
              >
                {t('people.memorySettings.nextPage')}
              </Button>
            </div>
          </SettingsCard>
        )}
      </SettingsSection>

      <SettingsPanelDialog
        open={isPresent(detail)}
        onOpenChange={(open) => {
          if (!open) setDetail(null)
        }}
        title={detail?.title ?? ''}
        description={detail?.description ?? ''}
        chroming="soft"
        size="lg"
      >
        <pre className={cx('entryContent')}>{detail?.content}</pre>
      </SettingsPanelDialog>
      <SettingsPanelDialog
        open={isPresent(removal)}
        onOpenChange={(open) => {
          if (!open) setRemoval(null)
        }}
        title={t('people.memorySettings.removeTitle')}
        description={t('people.memorySettings.removeDescription')}
        chroming="soft"
        size="md"
        footer={
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={removal?.submitting}
              onClick={() => setRemoval(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={removal?.submitting || removal?.issue === 'unknown'}
              onClick={() => void confirmRemoval()}
            >
              {t('people.memorySettings.remove')}
            </Button>
          </>
        }
      >
        <p className={cx('removalTarget')}>
          {removal?.personName} ·{' '}
          {t(
            removal?.provider === 'mem0'
              ? 'people.memorySettings.mem0'
              : 'people.memorySettings.local'
          )}
        </p>
        <p>{removal?.title}</p>
        {removal?.issue && (
          <p role="alert">
            {t(
              removal.issue === 'unknown'
                ? 'people.memorySettings.unknown'
                : 'people.memorySettings.notSaved'
            )}
          </p>
        )}
      </SettingsPanelDialog>
    </SettingsSection>
  )
}
