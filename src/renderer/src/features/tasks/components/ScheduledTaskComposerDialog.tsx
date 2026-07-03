/**
 * ScheduledTaskComposerDialog — 新建/编辑定时任务的弹窗（composer）。
 *
 * 参考 AirJelly 的 ScheduleComposerDialog 结构，但用 velar 自己的稳定控件与
 * {@link SettingsPanelDialog} 实现：头部固定（标题 + 说明）、字段区滚动、底部操作栏固定
 * （取消 / 创建·保存）。表单状态收敛在本组件内，底部按钮与字段区共享校验状态。
 * 调度编辑控件 {@link ScheduleDraftFields} 与对话内确认卡复用，避免重复实现。
 */
import { type ReactElement, useEffect, useState } from 'react'
import { FolderOpenIcon, PuzzlePieceIcon } from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type {
  ScheduledTask,
  ScheduledTaskCreateInput,
  ScheduledTaskUpdateInput,
} from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros/ui/primitives/overlays/Popover'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'

import { useInstalledSkills } from '@hooks/chat/useInstalledSkills'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  defaultScheduleFormDraft,
  formDraftToSchedule,
  isScheduleDraftSubmittable,
  type ScheduleFormDraft,
  scheduleToFormDraft,
} from '../models/scheduleFormat'

import { ScheduleDraftFields } from './ScheduleDraftFields'

import styles from '@/styles/features/tasks/TasksPage.module.css'

const cx = StyleUtils.bindCx(styles)

export type ScheduledTaskComposerState =
  | { mode: 'closed' }
  | { mode: 'create' }
  | { mode: 'edit'; task: ScheduledTask }

interface ScheduledTaskComposerDialogProps {
  state: ScheduledTaskComposerState
  submitting: boolean
  onCreate: (input: ScheduledTaskCreateInput) => void
  onUpdate: (input: ScheduledTaskUpdateInput) => void
  onClose: () => void
}

export function ScheduledTaskComposerDialog({
  state,
  submitting,
  onCreate,
  onUpdate,
  onClose,
}: ScheduledTaskComposerDialogProps): ReactElement {
  const { t } = useI18n()
  const isOpen = state.mode !== 'closed'
  const isEdit = state.mode === 'edit'
  const task = state.mode === 'edit' ? state.task : undefined

  const [name, setName] = useState('')
  const [prompt, setPrompt] = useState('')
  const [workspaceRoot, setWorkspaceRoot] = useState('')
  const [draft, setDraft] = useState<ScheduleFormDraft>(defaultScheduleFormDraft())
  const [skillMenuOpen, setSkillMenuOpen] = useState(false)
  const [pickingWorkspaceRoot, setPickingWorkspaceRoot] = useState(false)
  const [workspaceRootError, setWorkspaceRootError] = useState<Nullable<string>>(null)
  const installedSkills = useInstalledSkills()

  // 每次打开（或切换编辑目标）时用任务数据/默认值重置表单，避免残留上一次的输入。
  useEffect(() => {
    if (!isOpen) return
    setName(task?.name ?? '')
    setPrompt(task?.prompt ?? '')
    setWorkspaceRoot(task?.workspaceRoot ?? '')
    setWorkspaceRootError(null)
    setDraft(task ? scheduleToFormDraft(task.schedule) : defaultScheduleFormDraft())
  }, [isOpen, task])

  const updateDraft = (patch: Partial<ScheduleFormDraft>): void => {
    setDraft((previous) => ({ ...previous, ...patch }))
  }

  const canSubmit =
    !name.trim().isBlank &&
    !prompt.trim().isBlank &&
    isScheduleDraftSubmittable(draft) &&
    !submitting

  const handleSubmit = (): void => {
    const trimmedName = name.trim()
    const trimmedPrompt = prompt.trim()
    if (trimmedName.isBlank || trimmedPrompt.isBlank) return
    if (!isScheduleDraftSubmittable(draft)) return
    const schedule = formDraftToSchedule(draft)
    const normalizedRoot = workspaceRoot.trim() || null

    if (isEdit && task) {
      onUpdate({
        id: task.id,
        name: trimmedName,
        prompt: trimmedPrompt,
        schedule,
        workspaceRoot: normalizedRoot,
      })
    } else {
      onCreate({
        name: trimmedName,
        prompt: trimmedPrompt,
        schedule,
        workspaceRoot: normalizedRoot,
      })
    }
  }

  const handleImportSkillPrompt = async (skillId: string): Promise<void> => {
    const result = await rendererIpc.settings.readSkill({ id: skillId })
    if (result.ok) {
      setPrompt(result.data)
      setSkillMenuOpen(false)
    }
  }

  const handlePickWorkspaceRoot = async (): Promise<void> => {
    if (submitting || pickingWorkspaceRoot) return
    setPickingWorkspaceRoot(true)
    setWorkspaceRootError(null)
    try {
      const selectedPath = Result.unwrap(await rendererIpc.workspace.pickDirectory())
      const normalizedPath = selectedPath?.trim()
      if (!normalizedPath) return
      setWorkspaceRoot(normalizedPath)
    } catch (pickError) {
      setWorkspaceRootError(AppError.getMessage(pickError))
    } finally {
      setPickingWorkspaceRoot(false)
    }
  }

  return (
    <SettingsPanelDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !submitting) onClose()
      }}
      title={isEdit ? t('tasksPage.editTask') : t('tasksPage.newTask')}
      description={t('tasksPage.scheduledDescription')}
      chroming="soft"
      size="lg"
      className={cx('scheduledTaskComposerDialog')}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" onClick={handleSubmit} disabled={!canSubmit}>
            {isEdit ? t('common.save') : t('tasksPage.createTask')}
          </Button>
        </>
      }
    >
      <div className={cx('formCard')}>
        <div className={cx('formField')}>
          <label className={cx('formLabel')} htmlFor="scheduled-task-name">
            {t('tasksPage.fieldName')}
          </label>
          <Input
            id="scheduled-task-name"
            autoFocus
            value={name}
            placeholder={t('tasksPage.fieldNamePlaceholder')}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <div className={cx('formField')}>
          <div className={cx('fieldHeaderRow')}>
            <div className={cx('runbookLabelCluster')}>
              <label className={cx('formLabel')} htmlFor="scheduled-task-prompt">
                {t('tasksPage.fieldPrompt')}
              </label>
              <span className={cx('runbookLabelHint')}>{t('tasksPage.fieldPromptHint')}</span>
            </div>
            <Popover open={skillMenuOpen} onOpenChange={setSkillMenuOpen}>
              <PopoverAnchor asChild>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={submitting}
                  className={cx('skillImportButton')}
                  onClick={() => setSkillMenuOpen((open) => !open)}
                >
                  <PuzzlePieceIcon size={15} />
                  {t('tasksPage.importPromptFromSkill')}
                </Button>
              </PopoverAnchor>
              <PopoverContent
                align="end"
                sideOffset={8}
                className={cx('skillImportPopover')}
                widthStrategy="content"
              >
                {installedSkills.isEmpty ? (
                  <div className={cx('skillImportEmpty')}>{t('tasksPage.skillImportEmpty')}</div>
                ) : (
                  <div className={cx('skillImportList')}>
                    {installedSkills.map((skill) => (
                      <button
                        key={skill.id}
                        type="button"
                        className={cx('skillImportItem')}
                        onClick={() => void handleImportSkillPrompt(skill.id)}
                      >
                        <span className={cx('skillImportName')}>{skill.name}</span>
                        {!skill.description.isBlank && (
                          <span className={cx('skillImportDescription')}>{skill.description}</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </PopoverContent>
            </Popover>
          </div>
          <Textarea
            id="scheduled-task-prompt"
            value={prompt}
            rows={8}
            placeholder={t('tasksPage.fieldPromptPlaceholder')}
            onChange={(event) => setPrompt(event.target.value)}
          />
        </div>

        <div className={cx('formField')}>
          <span className={cx('formLabel')}>{t('tasksPage.fieldSchedule')}</span>
          <ScheduleDraftFields
            key={isEdit && task ? task.id : 'create'}
            draft={draft}
            onChange={updateDraft}
            idPrefix="scheduled-task"
            disabled={submitting}
          />
        </div>

        <div className={cx('formField')}>
          <label className={cx('formLabel')} htmlFor="scheduled-task-workspace">
            {t('tasksPage.fieldWorkspaceRoot')}
          </label>
          <div className={cx('workspaceDirectoryPicker')}>
            <Button
              id="scheduled-task-workspace"
              variant="outline"
              size="sm"
              disabled={submitting || pickingWorkspaceRoot}
              className={cx(
                'workspaceDirectoryValue',
                workspaceRoot.trim().isBlank && 'workspaceDirectoryPlaceholder'
              )}
              onClick={() => void handlePickWorkspaceRoot()}
            >
              <FolderOpenIcon size={16} />
              <span>{workspaceRoot.trim() || t('tasksPage.fieldWorkspaceRootPlaceholder')}</span>
            </Button>
          </div>
          {isPresent(workspaceRootError) && (
            <span className={cx('rruleHint', 'rruleHintWarning')}>{workspaceRootError}</span>
          )}
        </div>
      </div>
    </SettingsPanelDialog>
  )
}
