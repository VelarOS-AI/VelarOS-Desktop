// 从 GitHub 链接或系统选择器选中的本地目录导入简历。
import { type FormEvent, type ReactElement, useId, useRef, useState } from 'react'
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { GithubLogoIcon } from '@phosphor-icons/react/dist/csr/GithubLogo'
import type { PersonTemplate, PersonTemplateImportRequest } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { parseGitHubPersonSource } from '@shared/GitHubPersonSource'

import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/people/PersonTemplateCreate.module.css'

type Source = (typeof Sources)[number]['id']

const Sources = [
  { id: 'github', icon: GithubLogoIcon, label: 'people.template.github' },
  { id: 'local', icon: FolderOpenIcon, label: 'people.template.folder' },
] as const

export function PersonTemplateCreate({
  onImported,
}: {
  onImported(template: PersonTemplate): void
}): ReactElement {
  const { t, locale } = useI18n()
  const timers = useTimerScope('PersonTemplateCreate')
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [isGitHubOpen, setGitHubOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Nullable<AppError>>(null)

  const create = async (
    request: () => Promise<Nullable<PersonTemplateImportRequest>>
  ): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const input = await request()
      if (!input) return
      const template = Result.unwrap(await rendererIpc.people.importPersonTemplate(input))
      setGitHubOpen(false)
      onImported(template)
    } catch (failure) {
      setError(AppError.from(failure, 'IPC'))
    } finally {
      setBusy(false)
    }
  }

  const choose = (kind: Source): void => {
    setOpen(false)
    setError(null)
    if (kind === 'github') {
      setGitHubOpen(true)
      return
    }
    void create(async () => {
      const directory = Result.unwrap(await rendererIpc.system.pickDirectory())
      return directory ? { source: 'local', directory } : null
    })
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <Button
            ref={trigger}
            type="button"
            disabled={busy}
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={() => setOpen((current) => !current)}
          >
            {t(busy && !isGitHubOpen ? 'people.template.importing' : 'people.template.create')}
            <CaretDownIcon size={13} aria-hidden="true" />
          </Button>
        </PopoverAnchor>
        <PopoverContent
          side="bottom"
          align="end"
          sideOffset={6}
          widthStrategy="content"
          role="dialog"
          aria-label={t('people.template.create')}
          className={styles.menu}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (!isGitHubOpen) trigger.current?.focus()
          }}
        >
          {Sources.map(({ id, icon: Icon, label }) => (
            <Button
              key={id}
              type="button"
              variant="ghost"
              className={styles.choice}
              onClick={() => choose(id)}
            >
              <Icon size={19} aria-hidden="true" />
              {t(label)}
            </Button>
          ))}
        </PopoverContent>
      </Popover>
      {isGitHubOpen && (
        <GitHubImportForm
          busy={busy}
          onEdit={() => setError(null)}
          error={error ? translateAppErrorMessage(locale, error) : null}
          onClose={() => {
            setGitHubOpen(false)
            setError(null)
            timers.nextFrame(() => trigger.current?.focus())
          }}
          onSubmit={(url) => void create(async () => ({ source: 'github', url }))}
        />
      )}
      {error && !isGitHubOpen && (
        <p role="alert" className={styles.inlineError}>
          {translateAppErrorMessage(locale, error)}
        </p>
      )}
    </>
  )
}

function GitHubImportForm({
  busy,
  error,
  onClose,
  onSubmit,
  onEdit,
}: {
  onEdit(): void
  busy: boolean
  error: Nullable<string>
  onClose(): void
  onSubmit(url: string): void
}): ReactElement {
  const { t } = useI18n()
  const formId = useId()
  const [url, setUrl] = useState('')
  const repositoryUrl = url.trim()
  const source = parseGitHubPersonSource(repositoryUrl)
  const sourceLabel = source
    ? t(
        (
          {
            skill: 'people.template.githubSkill',
            directory: 'people.template.githubDirectory',
            document: 'people.template.githubDocument',
            repository: 'people.template.githubRepository',
          } as const
        )[source.kind]
      )
    : null
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (busy || !source) return
    onSubmit(repositoryUrl)
  }

  return (
    <SettingsPanelDialog
      open
      size="md"
      chroming="soft"
      description={t('people.template.githubHint')}
      title={t('people.template.githubTitle')}
      showClose={!busy}
      onOpenChange={(next) => {
        if (!next && !busy) onClose()
      }}
      footer={
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {t('people.template.cancel')}
          </Button>
          <Button type="submit" form={formId} disabled={busy || !source}>
            {t(busy ? 'people.template.importing' : 'people.template.confirm')}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} onSubmit={submit}>
        <div className={styles.field}>
          <Label htmlFor={`${formId}-url`}>{t('people.template.link')}</Label>
          <Input
            id={`${formId}-url`}
            type="text"
            spellCheck={false}
            aria-invalid={!!repositoryUrl && !source}
            autoComplete="off"
            required
            value={url}
            maxLength={2048}
            disabled={busy}
            placeholder="https://github.com/openai/skills"
            onChange={(event) => {
              onEdit()
              setUrl(event.target.value)
            }}
          />
        </div>
        {source && (
          <div className={styles.preview} role="status">
            <GithubLogoIcon size={24} aria-hidden="true" />
            <div>
              <strong>{source.repository}</strong>
              <span>{[sourceLabel, source.ref, source.path].filter(Boolean).join(' · ')}</span>
            </div>
          </div>
        )}
        {repositoryUrl && !source && (
          <p role="alert" className={styles.formError}>
            {t('errors.people.githubUrl')}
          </p>
        )}
        {error && (
          <p role="alert" className={styles.formError}>
            {error}
          </p>
        )}
      </form>
    </SettingsPanelDialog>
  )
}
