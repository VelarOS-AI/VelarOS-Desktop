import { Fragment, type ReactElement, useState } from 'react'
import { ArrowClockwiseIcon, EyeIcon, EyeSlashIcon, TrashIcon } from '@phosphor-icons/react'

import { isEmpty, isPresent } from '@velaros-ai/velaros/core'
import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from '@velaros-ai/ui/product/layout/Settings'
import type { MemoryEntry, MemoryType } from '@velaros-ai/velaros/memory/contracts'

import { useI18n } from '@/i18n/core/I18nContext'
import { type MessageKey } from '@/i18n/messages/index'

import { type MemoryScopeView, useMemorySettings } from './useMemorySettings'

import styles from '@/styles/features/MemorySettingsSection.module.css'

const cx = StyleUtils.bindCx(styles)

const MemoryTypeLabels: Record<MemoryType, MessageKey> = {
  user: 'settings.memoryTypeUser',
  feedback: 'settings.memoryTypeFeedback',
  work: 'settings.memoryTypeWork',
  reference: 'settings.memoryTypeReference',
}

/** 项目会话的作用域是 `project:<项目根>`，浏览器会话是 `site:<站点>`，系统会话共用 `system`。 */
const ProjectScopePrefix = 'project:'
const SiteScopePrefix = 'site:'

interface MemoryRemoval {
  scope: string
  entry: MemoryEntry
}

/**
 * 长期记忆：一个总开关，下面按作用域列出已存的记忆，能看正文、能删。
 *
 * 后台自动提取记忆，模型按需召回；这里控制总开关、查看来源和删除，删除同时留下防复活屏障。
 */
export function MemorySettingsSection(): ReactElement {
  const { t, locale } = useI18n()
  const memory = useMemorySettings()
  const [openEntries, setOpenEntries] = useState<ReadonlySet<string>>(() => new Set())
  const [removal, setRemoval] = useState<Nullable<MemoryRemoval>>(null)
  const [removing, setRemoving] = useState(false)

  const formatTime = (iso: string): string =>
    new Date(iso).toLocaleString(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })

  const scopeTitle = ({ scope }: MemoryScopeView): string => {
    if (scope.startsWith(ProjectScopePrefix))
      return (
        scope
          .slice(ProjectScopePrefix.length)
          .split(/[\\/]/)
          .filter((value) => !!value)
          .at(-1) ?? scope
      )
    if (scope.startsWith(SiteScopePrefix)) return scope.slice(SiteScopePrefix.length)
    return scope === 'system' ? t('settings.memoryScopeSystem') : scope
  }

  const toggleEntry = (key: string): void =>
    setOpenEntries((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })

  const confirmRemoval = async (): Promise<void> => {
    if (!removal) return
    setRemoving(true)
    const removed = await memory.remove(removal.scope, removal.entry)
    setRemoving(false)
    if (removed) setRemoval(null)
  }

  return (
    <SettingsSection
      title={t('settings.memoryTitle')}
      description={t('settings.memoryDescription')}
    >
      <SettingsCard data-tour-id="memory-settings-options">
        <SettingsRow
          title={t('settings.memoryEnabledLabel')}
          description={t('settings.memoryEnabledHint')}
        >
          <Switch size="sm" checked={memory.enabled} onCheckedChange={memory.setEnabled} />
        </SettingsRow>
      </SettingsCard>

      <SettingsSection
        title={t('settings.memoryEntriesTitle')}
        titleAddon={
          <IconButton
            size="icon-sm"
            variant="ghost"
            shape="round"
            label={t('common.refresh')}
            onClick={() => void memory.refresh()}
          >
            <ArrowClockwiseIcon size={16} />
          </IconButton>
        }
      >
        {memory.loading && isEmpty(memory.scopes) ? (
          <Spin spinning />
        ) : isEmpty(memory.scopes) ? (
          <SettingsCard>
            <p className={cx('emptyState')}>{t('settings.memoryEntriesEmpty')}</p>
          </SettingsCard>
        ) : (
          <div className={cx('scopes')}>
            {memory.scopes.map((scope) => (
              <SettingsCard key={scope.scope}>
                <SettingsRow
                  title={scopeTitle(scope)}
                  description={t('settings.memoryScopeMeta', {
                    count: scope.count,
                    time: formatTime(scope.updatedAt),
                  })}
                />
                {scope.entries.map((entry) => {
                  const key = `${scope.scope}\n${entry.id}`
                  const open = openEntries.has(key)
                  return (
                    <Fragment key={entry.id}>
                      <SettingsRow
                        title={entry.title}
                        description={entry.description}
                        action={<SettingsStatus>{t(MemoryTypeLabels[entry.type])}</SettingsStatus>}
                      >
                        <div className={cx('entryActions')}>
                          <IconButton
                            size="icon-sm"
                            variant="ghost"
                            label={t(
                              open ? 'settings.memoryHideContent' : 'settings.memoryShowContent'
                            )}
                            onClick={() => toggleEntry(key)}
                          >
                            {open ? <EyeSlashIcon size={16} /> : <EyeIcon size={16} />}
                          </IconButton>
                          <IconButton
                            size="icon-sm"
                            variant="destructiveGhost"
                            label={t('settings.memoryRemove')}
                            onClick={() => setRemoval({ scope: scope.scope, entry })}
                          >
                            <TrashIcon size={16} />
                          </IconButton>
                        </div>
                      </SettingsRow>
                      {open && <pre className={cx('entryContent')}>{entry.content}</pre>}
                    </Fragment>
                  )
                })}
              </SettingsCard>
            ))}
          </div>
        )}
      </SettingsSection>

      <SettingsPanelDialog
        open={isPresent(removal)}
        onOpenChange={(open) => {
          if (!open) setRemoval(null)
        }}
        title={t('settings.memoryRemoveDialogTitle')}
        description={t('settings.memoryRemoveDialogDescription', {
          title: removal?.entry.title ?? '',
        })}
        chroming="soft"
        size="md"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={removing}
              onClick={() => setRemoval(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={removing}
              onClick={() => void confirmRemoval()}
            >
              {t('settings.memoryRemove')}
            </Button>
          </>
        }
      >
        {null}
      </SettingsPanelDialog>
    </SettingsSection>
  )
}
