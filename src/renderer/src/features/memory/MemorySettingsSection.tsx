import { type ReactElement, useState } from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise'
import { EyeIcon } from '@phosphor-icons/react/dist/csr/Eye'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'

import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { CollapsibleBlockFrame } from '@velaros-ai/ui/primitives/layout/CollapsibleBlockFrame'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from '@velaros-ai/ui/product/layout/Settings'
import { isEmpty, isPresent } from '@velaros-ai/velaros/core'
import type { MemoryEntry, MemoryType } from '@velaros-ai/velaros/memory/contracts'

import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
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
const MemoryPageSize = 5

interface MemoryRemoval {
  id: symbol
  scope: string
  entry: MemoryEntry
  submitting: boolean
}

/**
 * 长期记忆：一个总开关，下面按作用域列出已存的记忆，能看正文、能删。
 *
 * 后台自动提取记忆，模型按需召回；这里控制总开关、查看来源和删除，删除同时留下防复活屏障。
 */
export function MemorySettingsSection(): ReactElement {
  const { t, locale } = useI18n()
  const memory = useMemorySettings()
  const [openScopes, setOpenScopes] = useState<ReadonlySet<string>>(() => new Set())
  const [pages, setPages] = useState<Record<string, number>>({})
  const [detail, setDetail] = useState<Nullable<MemoryEntry>>(null)
  const [removal, setRemoval] = useState<Nullable<MemoryRemoval>>(null)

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

  const toggleScope = (key: string): void =>
    setOpenScopes((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })

  const confirmRemoval = async (): Promise<void> => {
    if (!removal || removal.submitting) return
    setRemoval((current) =>
      current?.id === removal.id ? { ...current, submitting: true } : current
    )
    const removed = await memory.remove(removal.scope, removal.entry)
    setRemoval((current) => {
      if (current?.id !== removal.id) return current
      return removed ? null : { ...current, submitting: false }
    })
  }

  return (
    <SettingsSection
      title={t('settings.memoryTitle')}
      description={t('settings.memoryDescription')}
    >
      <SettingsCard data-tour-id="memory-settings-options">
        <AppConfigStatus status={memory.configStatus} />
        <SettingsRow
          title={t('settings.memoryEnabledLabel')}
          description={t('settings.memoryEnabledHint')}
        >
          <Switch
            size="sm"
            checked={memory.enabled}
            disabled={!memory.configStatus.isReady || memory.configStatus.isSaving}
            onCheckedChange={memory.setEnabled}
          />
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
        {memory.error && (
          <SettingsCard>
            <p role="alert" className={cx('emptyState')}>
              {translateAppErrorMessage(locale, memory.error)}
            </p>
          </SettingsCard>
        )}
        {memory.loading && isEmpty(memory.scopes) ? (
          <Spin spinning />
        ) : isEmpty(memory.scopes) ? (
          !memory.error && (
            <SettingsCard>
              <p className={cx('emptyState')}>{t('settings.memoryEntriesEmpty')}</p>
            </SettingsCard>
          )
        ) : (
          <div className={cx('scopes')}>
            {memory.scopes.map((scope) => {
              const pageCount = Math.max(1, Math.ceil(scope.entries.length / MemoryPageSize))
              const page = Math.min(pages[scope.scope] ?? 1, pageCount)
              const entries = scope.entries.slice(
                (page - 1) * MemoryPageSize,
                page * MemoryPageSize
              )
              return (
                <CollapsibleBlockFrame
                  key={scope.scope}
                  open={openScopes.has(scope.scope)}
                  onOpenChange={() => toggleScope(scope.scope)}
                  title={scopeTitle(scope)}
                  meta={t('settings.memoryScopeMeta', {
                    count: scope.count,
                    time: formatTime(scope.updatedAt),
                  })}
                  expandLabel={t('settings.memoryExpandScope')}
                  collapseLabel={t('settings.memoryCollapseScope')}
                >
                  <SettingsCard className={cx('scopeEntries')}>
                    {entries.map((entry) => (
                      <SettingsRow
                        key={entry.id}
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
                            label={t('settings.memoryRemove')}
                            onClick={() =>
                              setRemoval({
                                id: Symbol('memory-removal'),
                                scope: scope.scope,
                                entry,
                                submitting: false,
                              })
                            }
                          >
                            <TrashIcon size={16} />
                          </IconButton>
                        </div>
                      </SettingsRow>
                    ))}
                    {pageCount > 1 && (
                      <div className={cx('pagination')}>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={page === 1}
                          onClick={() =>
                            setPages((current) => ({ ...current, [scope.scope]: page - 1 }))
                          }
                        >
                          {t('settings.memoryPreviousPage')}
                        </Button>
                        <span aria-live="polite">
                          {t('settings.memoryPageMeta', { page, total: pageCount })}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={page === pageCount}
                          onClick={() =>
                            setPages((current) => ({ ...current, [scope.scope]: page + 1 }))
                          }
                        >
                          {t('settings.memoryNextPage')}
                        </Button>
                      </div>
                    )}
                  </SettingsCard>
                </CollapsibleBlockFrame>
              )
            })}
          </div>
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
              disabled={removal?.submitting}
              onClick={() => setRemoval(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={removal?.submitting}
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
