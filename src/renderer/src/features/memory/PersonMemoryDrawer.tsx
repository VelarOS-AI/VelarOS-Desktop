// 成员详情中的记忆侧栏，按更新时间展示条目并保留原始来源删除确认。
import { type ReactElement, useEffect, useRef, useState } from 'react'
import { ArrowClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowClockwise'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import type { PersonMemoryProviderId, PersonMemoryRemoveRequest } from '@velaros/ipc'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Spin } from '@velaros-ai/ui/primitives/display/Spin'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import type { MemoryType } from '@velaros-ai/velaros/memory/contracts'

import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import type { MessageKey } from '@/i18n/messages/index'

import { usePersonMemory } from './usePersonMemory'

import styles from '@/styles/features/PersonMemoryDrawer.module.css'

interface MemoryRemoval {
  token: symbol
  request: PersonMemoryRemoveRequest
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

export function PersonMemoryDrawer({
  personId,
  personName,
  onClose,
}: {
  personId: string
  personName: string
  onClose: () => void
}): ReactElement {
  const { t, locale } = useI18n()
  const memory = usePersonMemory(personId)
  const opener = useRef(document.activeElement)
  const [removal, setRemoval] = useState<Nullable<MemoryRemoval>>(null)
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const records = memory.records.toSorted(
    (left, right) => (memoryTime(right.updatedAt) ?? 0) - (memoryTime(left.updatedAt) ?? 0)
  )

  useEffect(() => {
    setRemoval(null)
  }, [memory.accountRevision])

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
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className={cx('drawer')}
        showClose={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (opener.current instanceof HTMLElement) opener.current.focus()
        }}
      >
        <div className={cx('header')}>
          <div>
            <DialogTitle>{t('people.memory.title', { name: personName })}</DialogTitle>
            <DialogDescription>
              {t('people.memory.timeline')} ·{' '}
              {t(
                memory.provider === 'mem0'
                  ? 'people.memorySettings.mem0'
                  : 'people.memorySettings.local'
              )}
            </DialogDescription>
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
            <DialogClose asChild>
              <IconButton size="icon-sm" variant="ghost" label={t('common.closeDialog')}>
                <XIcon size={16} />
              </IconButton>
            </DialogClose>
          </div>
        </div>
        <div className={cx('body')} aria-busy={memory.loading}>
          <AppConfigStatus status={memory.configStatus} />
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
              <p className={cx('empty')}>{t('people.memorySettings.empty')}</p>
            )}
          <ol className={cx('timeline')} aria-label={t('people.memory.timeline')}>
            {records.map((entry) => {
              const updatedAt = memoryTime(entry.updatedAt)
              return (
                <li key={`${entry.reference.source}:${entry.reference.id}`} className={cx('entry')}>
                  <div className={cx('entryMeta')}>
                    <time dateTime={updatedAt === null ? undefined : entry.updatedAt!}>
                      {updatedAt === null
                        ? t('people.memory.unknownDate')
                        : dates.format(updatedAt)}
                    </time>
                    <span>{t(MemoryTypeLabels[entry.type])}</span>
                  </div>
                  <div className={cx('entryHeading')}>
                    <h3>{entry.title}</h3>
                    <IconButton
                      size="icon-sm"
                      variant="destructiveGhost"
                      label={t('people.memorySettings.remove')}
                      onClick={() =>
                        setRemoval({
                          token: Symbol('person-memory-removal'),
                          request: { personId, ...entry.reference },
                          provider: memory.provider,
                          title: entry.title,
                          submitting: false,
                          issue: null,
                        })
                      }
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
              )
            })}
          </ol>
        </div>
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
            {personName} ·{' '}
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
      </DialogContent>
    </Dialog>
  )
}

function memoryTime(value: Nullable<string>): Nullable<number> {
  const timestamp = value ? Date.parse(value) : NaN
  return Number.isNaN(timestamp) ? null : timestamp
}
