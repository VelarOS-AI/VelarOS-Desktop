// 一个来源菜单承载三个创建入口，本地目录从系统选择器直接保存。
import { type FormEvent, type ReactElement, useId, useRef, useState } from 'react'
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { GithubLogoIcon } from '@phosphor-icons/react/dist/csr/GithubLogo'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import type { PersonTemplate, PersonTemplateImportRequest } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/people/PersonTemplateCreate.module.css'

type Source = PersonTemplateImportRequest['source']
type DialogSource = Exclude<Source, 'local'>

const Sources = [
  { id: 'github', icon: GithubLogoIcon, label: 'people.template.github' },
  { id: 'local', icon: FolderOpenIcon, label: 'people.template.folder' },
  { id: 'custom', icon: PencilSimpleIcon, label: 'people.template.custom' },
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
  const [source, setSource] = useState<Nullable<DialogSource>>(null)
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
      setSource(null)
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
    if (kind !== 'local') {
      setSource(kind)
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
            <PlusIcon size={17} aria-hidden="true" />
            {t(busy && !source ? 'people.template.importing' : 'people.template.create')}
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
            if (!source) trigger.current?.focus()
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
      {source && (
        <TemplateForm
          key={source}
          source={source}
          busy={busy}
          error={error ? translateAppErrorMessage(locale, error) : null}
          onClose={() => {
            setSource(null)
            setError(null)
            timers.nextFrame(() => trigger.current?.focus())
          }}
          onSubmit={(request) => void create(async () => request)}
        />
      )}
      {error && !source && (
        <p role="alert" className={styles.inlineError}>
          {translateAppErrorMessage(locale, error)}
        </p>
      )}
    </>
  )
}

function TemplateForm({
  source,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  source: DialogSource
  busy: boolean
  error: Nullable<string>
  onClose(): void
  onSubmit(request: PersonTemplateImportRequest): void
}): ReactElement {
  const { t } = useI18n()
  const formId = useId()
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [instructions, setInstructions] = useState('')
  const [category, setCategory] = useState('')
  const [tags, setTags] = useState('')
  const isGitHub = source === 'github'
  const canSubmit = isGitHub ? url.trim() : name.trim() && description.trim() && instructions.trim()
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (busy || !canSubmit) return
    if (isGitHub) {
      onSubmit({ source, url: url.trim() })
      return
    }
    onSubmit({
      source,
      name: name.trim(),
      description: description.trim(),
      instructions: instructions.trim(),
      ...(category.trim() ? { category: category.trim() } : {}),
      tags: tags
        .split(/[,，]/u)
        .map((tag) => tag.trim())
        .filter(Boolean),
    })
  }

  return (
    <SettingsPanelDialog
      open
      size={isGitHub ? 'md' : 'lg'}
      title={t(isGitHub ? 'people.template.githubTitle' : 'people.template.customTitle')}
      showClose={!busy}
      onOpenChange={(next) => {
        if (!next && !busy) onClose()
      }}
      footer={
        <>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {t('people.template.cancel')}
          </Button>
          <Button type="submit" form={formId} disabled={busy || !canSubmit}>
            {t(
              busy
                ? 'people.template.importing'
                : isGitHub
                  ? 'people.template.confirm'
                  : 'people.template.save'
            )}
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.form} onSubmit={submit}>
        {isGitHub ? (
          <div className={styles.field}>
            <Label htmlFor={`${formId}-url`}>{t('people.template.link')}</Label>
            <Input
              id={`${formId}-url`}
              type="url"
              autoComplete="off"
              required
              value={url}
              maxLength={2048}
              disabled={busy}
              placeholder="https://github.com/owner/repository"
              onChange={(event) => setUrl(event.target.value)}
            />
          </div>
        ) : (
          <>
            <div className={styles.field}>
              <Label htmlFor={`${formId}-name`}>{t('people.template.name')}</Label>
              <Input
                id={`${formId}-name`}
                value={name}
                maxLength={80}
                required
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className={styles.field}>
              <Label htmlFor={`${formId}-description`}>{t('people.template.description')}</Label>
              <Textarea
                id={`${formId}-description`}
                value={description}
                maxLength={2000}
                rows={2}
                required
                disabled={busy}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>
            <div className={styles.field}>
              <Label htmlFor={`${formId}-instructions`}>{t('people.template.instructions')}</Label>
              <Textarea
                id={`${formId}-instructions`}
                value={instructions}
                maxLength={32000}
                rows={7}
                required
                disabled={busy}
                onChange={(event) => setInstructions(event.target.value)}
              />
            </div>
            <div className={styles.optionalFields}>
              <div className={styles.field}>
                <Label htmlFor={`${formId}-category`}>{t('people.template.category')}</Label>
                <Input
                  id={`${formId}-category`}
                  value={category}
                  maxLength={80}
                  disabled={busy}
                  onChange={(event) => setCategory(event.target.value)}
                />
              </div>
              <div className={styles.field}>
                <Label htmlFor={`${formId}-tags`}>{t('people.template.tags')}</Label>
                <Input
                  id={`${formId}-tags`}
                  value={tags}
                  maxLength={512}
                  disabled={busy}
                  placeholder={t('people.template.tagsHint')}
                  onChange={(event) => setTags(event.target.value)}
                />
              </div>
            </div>
          </>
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
