// 组建团队时从人才简历创建独立负责人；团队创建重试复用已生成的人员。
import { type ReactElement, useId, useLayoutEffect, useRef, useState } from 'react'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import type { Person, PersonTemplate, Team, WorkbenchBinding } from '@velaros/ipc'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { Log, toOptional } from '@velaros-ai/velaros/core'
import { AppError, createAbortError } from '@velaros-ai/velaros/core/error'
import { currentPlatform } from '@velaros-ai/velaros/core/platform'
import { Result } from '@velaros-ai/velaros/core/result'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { TeamOperationError } from './TeamOperationError'

import styles from '@/styles/features/teams/TeamCreateDialog.module.css'

interface TeamCreateDialogProps {
  templates: readonly PersonTemplate[]
  initialTemplateId?: string
  busy: boolean
  failure: Nullable<AppError>
  onCreate(operation: () => Promise<Team>): Promise<Nullable<Team>>
  onCreated(team: Team): void
  onClose(): void
}

export function TeamCreateDialog({
  templates,
  initialTemplateId,
  busy,
  failure,
  onCreate,
  onCreated,
  onClose,
}: TeamCreateDialogProps): ReactElement {
  const { t } = useI18n()
  const fieldId = useId()
  const [name, setName] = useState(() => t('teams.defaultName'))
  const [templateId, setTemplateId] = useState(initialTemplateId ?? templates[0]?.id ?? '')
  const [directory, setDirectory] = useState<Nullable<string>>(null)
  const [pickingDirectory, setPickingDirectory] = useState(false)
  const [directoryFailure, setDirectoryFailure] = useState<Nullable<AppError>>(null)
  const createdPeople = useRef(new Map<string, Person>())
  const mounted = useRef(false)
  const pickerPending = useRef(false)
  const template = templates.find((entry) => entry.id === templateId)
  const disabled = busy || pickingDirectory

  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const chooseDirectory = async (): Promise<void> => {
    if (disabled || pickerPending.current) return
    pickerPending.current = true
    setPickingDirectory(true)
    setDirectoryFailure(null)
    try {
      const selected = Result.unwrap(await rendererIpc.system.pickDirectory())
      if (mounted.current && selected) setDirectory(selected)
    } catch (error) {
      Log.tag('TeamCreateDialog').caught('选择团队项目目录失败', error)
      if (mounted.current) setDirectoryFailure(AppError.from(error, 'IPC'))
    } finally {
      pickerPending.current = false
      if (mounted.current) setPickingDirectory(false)
    }
  }

  const create = async (): Promise<void> => {
    if (disabled || !template || !name.trim()) return
    setDirectoryFailure(null)
    const team = await onCreate(async () => {
      let person = createdPeople.current.get(template.id)
      if (!person) {
        person = Result.unwrap(
          await rendererIpc.people.createPerson({ templateId: template.id, name: template.name })
        )
        if (!mounted.current) throw createAbortError()
        createdPeople.current.set(template.id, person)
      }
      const binding: WorkbenchBinding = {
        space: directory ? WorkspaceSpaceKind.Project : WorkspaceSpaceKind.System,
        workspaceRoot: directory,
        browserSiteUrl: null,
      }
      return Result.unwrap(
        await rendererIpc.teams.create({
          expectedRevision: 0,
          name: name.trim(),
          leaderPersonId: person.id,
          binding,
        })
      )
    })
    if (team && mounted.current) onCreated(team)
  }

  return (
    <SettingsPanelDialog
      open
      title={t('teams.create')}
      size="md"
      onOpenChange={(open) => {
        if (!open && !disabled) onClose()
      }}
      footer={
        <>
          <Button variant="outline" disabled={disabled} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={fieldId} disabled={disabled || !name.trim() || !template}>
            {t('teams.create')}
          </Button>
        </>
      }
    >
      <form
        id={fieldId}
        onSubmit={(event) => {
          event.preventDefault()
          void create()
        }}
      >
        <Stack gap="lg">
          <TeamOperationError error={directoryFailure ?? failure} />
          <Stack gap="xs">
            <Label htmlFor={`${fieldId}-name`}>{t('teams.name')}</Label>
            <Input
              id={`${fieldId}-name`}
              maxLength={60}
              autoComplete="off"
              value={name}
              disabled={disabled}
              onChange={(event) => setName(event.target.value)}
            />
          </Stack>
          <Stack gap="xs">
            <Label htmlFor={`${fieldId}-leader`}>{t('teams.leader')}</Label>
            <Select
              id={`${fieldId}-leader`}
              value={templateId}
              disabled={disabled || templates.length === 0}
              placeholder={t('teams.selectLeaderProfile')}
              onChange={setTemplateId}
              options={templates.map((entry) => ({
                value: entry.id,
                label: entry.name,
                description: entry.description,
              }))}
            />
            <p className={styles.description}>{template?.description ?? t('teams.noProfiles')}</p>
          </Stack>
          <Stack gap="xs">
            <Label htmlFor={`${fieldId}-directory`}>{t('teams.directoryOptional')}</Label>
            <Inline gap="sm">
              <Button
                id={`${fieldId}-directory`}
                variant="outline"
                className={styles.directory}
                disabled={disabled}
                aria-label={directory ?? t('teams.chooseDirectory')}
                title={toOptional(directory)}
                onClick={() => void chooseDirectory()}
              >
                <FolderOpenIcon size={16} />
                <span>
                  {directory
                    ? currentPlatform.getPathTextBaseName(directory) || directory
                    : t('teams.chooseDirectory')}
                </span>
              </Button>
              {directory && (
                <Button variant="ghost" disabled={disabled} onClick={() => setDirectory(null)}>
                  {t('teams.removeDirectory')}
                </Button>
              )}
            </Inline>
          </Stack>
        </Stack>
      </form>
    </SettingsPanelDialog>
  )
}
