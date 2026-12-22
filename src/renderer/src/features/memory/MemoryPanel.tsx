// 本机用户和成员共用的记忆时间线，按更新时间展示条目并保留原始来源删除确认。
import { type ReactElement, useEffect, useId, useState } from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise'
import { BookmarkSimpleIcon } from '@phosphor-icons/react/dist/csr/BookmarkSimple'
import { BrainIcon } from '@phosphor-icons/react/dist/csr/Brain'
import { BriefcaseIcon } from '@phosphor-icons/react/dist/csr/Briefcase'
import { ChatTeardropTextIcon } from '@phosphor-icons/react/dist/csr/ChatTeardropText'
import { UserCircleIcon } from '@phosphor-icons/react/dist/csr/UserCircle'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import type { MemoryProviderId, MemoryRecord, MemoryRemoveRequest } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import type { MemoryType } from '@velaros-ai/velaros/memory/contracts'

import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { SettingsDetailDialog } from '@/components/settings/SettingsDetailDialog'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import type { MessageKey } from '@/i18n/messages/index'

import { useMemoryEntries } from './useMemoryEntries'

import styles from '@/styles/features/MemoryPanel.module.css'

interface MemoryRemoval {
  token: symbol
  request: MemoryRemoveRequest
  provider: MemoryProviderId
  title: string
  submitting: boolean
  issue: Nullable<'not-saved' | 'unknown'>
}

const cx = StyleUtils.bindCx(styles)
const MemoryTypeIcons = {
  user: UserCircleIcon,
  feedback: ChatTeardropTextIcon,
  work: BriefcaseIcon,
  reference: BookmarkSimpleIcon,
}
const MemoryTypeLabels: Record<MemoryType, MessageKey> = {
  user: 'settings.memoryTypeUser',
  feedback: 'settings.memoryTypeFeedback',
  work: 'settings.memoryTypeWork',
  reference: 'settings.memoryTypeReference',
}

export function MemoryPanel({
  personId,
  title,
}: {
  personId: Nullable<string>
  title: string
}): ReactElement {
  const { t, locale } = useI18n()
  const memory = useMemoryEntries(personId)
  const personal = personId === null
  const heading = useId()
  const [removal, setRemoval] = useState<Nullable<MemoryRemoval>>(null)
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const records = memory.records.toSorted(
    (left, right) => (memoryTime(right.updatedAt) ?? 0) - (memoryTime(left.updatedAt) ?? 0)
  )

  useEffect(() => {
    setRemoval(null)
  }, [personId])

  const providerLabel = t(
    memory.provider === 'mem0' ? 'people.memorySettings.mem0' : 'people.memorySettings.local'
  )
  const entryDate = (entry: MemoryRecord): ReactElement => {
    const updatedAt = memoryTime(entry.updatedAt)
    return (
      <time dateTime={updatedAt === null ? undefined : entry.updatedAt!}>
        {updatedAt === null ? t('people.memory.unknownDate') : dates.format(updatedAt)}
      </time>
    )
  }
  const requestRemoval = (entry: MemoryRecord): void => {
    setRemoval({
      token: Symbol('memory-entry-removal'),
      request: { personId, ...entry.reference },
      provider: memory.provider,
      title: entry.title,
      submitting: false,
      issue: null,
    })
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

  return (
    <section className={cx('panel', personal && 'personal')} aria-labelledby={heading}>
      <div className={cx('header')}>
        <div>
          <h2 id={heading}>{title}</h2>
          <p>
            {!personal && <>{t('people.memory.timeline')} · </>}
            {providerLabel}
          </p>
        </div>
        <div className={cx('headerActions')}>
          <IconButton
            size="icon-sm"
            variant="ghost"
            label={t('common.refresh')}
            disabled={memory.loading || !memory.configStatus.isReady}
            onClick={() => void memory.refresh()}
          >
            <ArrowClockwiseIcon size={16} />
          </IconButton>
        </div>
      </div>
      <div className={cx('body')} aria-busy={memory.loading}>
        {!personal && <AppConfigStatus status={memory.configStatus} />}
        {memory.error ? (
          <p role="alert" className={cx('empty')}>
            {translateAppErrorMessage(locale, memory.error)}
          </p>
        ) : (
          memory.skipped && (
            <p role="alert" className={cx('empty')}>
              {t('people.memorySettings.loadFailed')}
            </p>
          )
        )}
        {memory.loading && (
          <div className={cx('loading')}>
            <Spin spinning />
          </div>
        )}
        {!memory.loading &&
          !memory.error &&
          !memory.skipped &&
          memory.configStatus.isReady &&
          records.length === 0 && (
            <p className={cx('empty')}>
              {personal && <BrainIcon size={36} weight="duotone" aria-hidden="true" />}
              {t('people.memorySettings.empty')}
            </p>
          )}
        {personal ? (
          Array.from(
            Map.groupBy(records, (entry) => entry.type),
            ([type, entries]) => {
              const TypeIcon = MemoryTypeIcons[type]
              const label = t(MemoryTypeLabels[type])
              return (
                <section key={type} className={cx('group')}>
                  <h3>
                    <span className={cx('entryIcon')} data-type={type}>
                      <TypeIcon size={17} weight="duotone" aria-hidden="true" />
                    </span>
                    {label}
                  </h3>
                  <ol aria-label={label}>
                    {entries.map((entry) => (
                      <PersonalMemoryRow
                        key={`${entry.reference.source}:${entry.reference.id}`}
                        entry={entry}
                        date={entryDate(entry)}
                        provider={providerLabel}
                        onRemove={() => requestRemoval(entry)}
                      />
                    ))}
                  </ol>
                </section>
              )
            }
          )
        ) : (
          <ol className={cx('timeline')} aria-label={t('people.memory.timeline')}>
            {records.map((entry) => (
              <li key={`${entry.reference.source}:${entry.reference.id}`} className={cx('entry')}>
                <div className={cx('entryMeta')}>
                  {entryDate(entry)}
                  <span>{t(MemoryTypeLabels[entry.type])}</span>
                </div>
                <div className={cx('entryHeading')}>
                  <h3>{entry.title}</h3>
                  <IconButton
                    size="icon-sm"
                    variant="destructiveGhost"
                    label={t('people.memorySettings.remove')}
                    onClick={() => requestRemoval(entry)}
                  >
                    <TrashIcon size={15} />
                  </IconButton>
                </div>
                {entry.description && <p className={cx('description')}>{entry.description}</p>}
                <details className={cx('content')}>
                  <summary>{t('settings.memoryShowContent')}</summary>
                  <pre>{entry.content}</pre>
                </details>
              </li>
            ))}
          </ol>
        )}
      </div>
      {(!personal || memory.page > 1 || memory.nextPage !== null) && (
        <div className={cx('pagination')}>
          <Button
            size="sm"
            variant="ghost"
            disabled={memory.loading || memory.page === 1}
            onClick={() => memory.setPage(memory.page - 1)}
          >
            {t('people.memorySettings.previousPage')}
          </Button>
          <span aria-live="polite">{t('people.memorySettings.page', { page: memory.page })}</span>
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
      )}
      <SettingsPanelDialog
        open={removal !== null}
        onOpenChange={(open) => {
          if (!open) setRemoval(null)
        }}
        title={t('people.memorySettings.removeTitle')}
        description={t('people.memorySettings.removeDescription')}
        chroming="soft"
        size="md"
        footer={
          <>
            <Button size="sm" variant="outline" onClick={() => setRemoval(null)}>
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
          {title} ·{' '}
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
    </section>
  )
}

function memoryTime(value: Nullable<string>): Nullable<number> {
  const timestamp = value ? Date.parse(value) : NaN
  return Number.isNaN(timestamp) ? null : timestamp
}

function PersonalMemoryRow({
  entry,
  date,
  provider,
  onRemove,
}: {
  entry: MemoryRecord
  date: ReactElement
  provider: string
  onRemove(): void
}): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const TypeIcon = MemoryTypeIcons[entry.type]
  const description =
    entry.description !== entry.title && entry.description !== entry.content
      ? entry.description
      : ''
  const preview = entry.content !== entry.title ? entry.content : description
  return (
    <li className={cx('row')}>
      <button
        type="button"
        className={cx('rowAction')}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <strong>{entry.title}</strong>
        {date}
        {preview && <span>{preview}</span>}
      </button>
      <IconButton
        size="icon-sm"
        variant="destructiveGhost"
        className={cx('remove')}
        label={t('people.memorySettings.remove')}
        onClick={onRemove}
      >
        <TrashIcon size={15} />
      </IconButton>
      {open && (
        <SettingsDetailDialog
          icon={
            <span className={cx('entryIcon')} data-type={entry.type}>
              <TypeIcon size={24} weight="duotone" aria-hidden="true" />
            </span>
          }
          title={entry.title}
          metadata={
            <>
              {t(MemoryTypeLabels[entry.type])} · {provider} · {date}
            </>
          }
          onClose={() => setOpen(false)}
        >
          {description && <p className={cx('detailDescription')}>{description}</p>}
          <p className={cx('detailText')}>{entry.content}</p>
          {!!entry.tags.length && (
            <ul className={cx('tags')}>
              {Array.from(new Set(entry.tags), (tag) => (
                <li key={tag}>{tag}</li>
              ))}
            </ul>
          )}
        </SettingsDetailDialog>
      )}
    </li>
  )
}
