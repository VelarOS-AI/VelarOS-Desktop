import { memo, useCallback, useId, useRef, useState, type ChangeEvent, type DragEvent, type ReactElement } from 'react'
import { Trash2Icon } from 'lucide-react'
import { UploadSimpleIcon } from '@phosphor-icons/react'
import {
  Badge,
  BusinessSurface,
  Button,
  Checkbox,
  Input,
  NumberInput,
  SettingsPanelDialog,
  Switch,
  Textarea,
} from '@/components/ui'
import { StyleUtils } from '@/utils/style/style.utils'
import memoryFormStyles from '@/styles/components/settings/memory/MemorySettingsPanel.module.css'
import dialogStyles from '@/styles/components/business/skill/SkillEditorDialog.module.css'
import type { SkillManagementEditorState, SkillManagementPanelCopy } from './SkillManagementPanel'
import styles from '@/styles/components/business/skill/SkillManagementPanel.module.css'

const cx = StyleUtils.bindCx(styles)

/** Text-based skill / config sources shown in the file picker (extensions + common MIME hints). */
const SKILL_FILE_ACCEPT =
  '.md,.markdown,.txt,.yaml,.yml,.json,.toml,.xml,.ini,.conf,.cfg,.properties,.env,.editorconfig,' +
  'text/plain,text/markdown,text/yaml,text/x-yaml,application/x-yaml,application/json,application/toml'

const SKILL_FILE_STRIP_EXT =
  /\.(?:md|markdown|txt|yaml|yml|json|toml|xml|ini|conf|cfg|properties|env|editorconfig)$/i

function basenameLabel(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? fileName
  const stripped = base.replace(SKILL_FILE_STRIP_EXT, '').trim()
  return stripped.length > 0 ? stripped : base
}

export interface SkillEditorDialogProps {
  open: boolean
  copy: SkillManagementPanelCopy
  editor: SkillManagementEditorState
  onOpenChange: (open: boolean) => void
}

function SkillEditorDialogImpl({
  open,
  copy,
  editor,
  onOpenChange,
}: SkillEditorDialogProps): ReactElement {
  const title = editor.mode === 'creating' ? copy.newTitle : copy.editorTitle
  const description = editor.mode === 'creating' ? copy.createDialogDescription : copy.editorDialogDescription
  const fileInputRef = useRef<HTMLInputElement>(null)
  const fileInputId = useId()
  const [dragActive, setDragActive] = useState(false)

  const applyFile = useCallback(
    (file: File | undefined): void => {
      if (!file) {
        return
      }
      const reader = new FileReader()
      reader.onload = (): void => {
        const text = String(reader.result ?? '')
        editor.onMarkdownChange(text)
        editor.onLabelChange(basenameLabel(file.name))
      }
      reader.readAsText(file, 'UTF-8')
    },
    [editor],
  )

  const onInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>): void => {
      const file = event.target.files?.[0]
      applyFile(file)
      event.target.value = ''
    },
    [applyFile],
  )

  const onDrop = useCallback(
    (event: DragEvent<HTMLDivElement>): void => {
      event.preventDefault()
      setDragActive(false)
      const file = event.dataTransfer.files?.[0]
      applyFile(file)
    },
    [applyFile],
  )

  const isCreating = editor.mode === 'creating'

  return (
    <SettingsPanelDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      chroming="soft"
      size="lg"
      bodyClassName="pr-2"
      footer={
        isCreating ? (
          <>
            <Button type="button" variant="outline" size="sm" onClick={editor.onDelete}>
              {copy.cancelLabel}
            </Button>
            <Button type="button" size="sm" onClick={editor.onSave}>
              {copy.saveLabel}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="outline" size="sm" onClick={editor.onDelete}>
              <Trash2Icon size={15} />
              {copy.deleteLabel}
            </Button>
            <Button type="button" size="sm" onClick={editor.onSave}>
              {copy.saveLabel}
            </Button>
          </>
        )
      }
    >
      {isCreating ? (
        <div className={memoryFormStyles.formGrid}>
          <div className={memoryFormStyles.formRow}>
            <label className={memoryFormStyles.formLabel} htmlFor={fileInputId}>
              {copy.createFileFieldLabel}
            </label>
            <BusinessSurface
              variant="default"
              padded
              className={StyleUtils.cx(dialogStyles.createDropFlex, dragActive && dialogStyles.createDropActive)}
              onDragEnter={(event) => {
                event.preventDefault()
                setDragActive(true)
              }}
              onDragOver={(event) => {
                event.preventDefault()
              }}
              onDragLeave={(event) => {
                event.preventDefault()
                if (event.currentTarget === event.target) {
                  setDragActive(false)
                }
              }}
              onDrop={onDrop}
            >
              <input
                id={fileInputId}
                ref={fileInputRef}
                type="file"
                accept={SKILL_FILE_ACCEPT}
                className={dialogStyles.hiddenInput}
                aria-label={copy.createPickFile}
                onChange={onInputChange}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <UploadSimpleIcon size={16} />
                {copy.createPickFile}
              </Button>
              <p className={dialogStyles.createDropHint}>{copy.createFileHint}</p>
              {editor.markdown.trim().length > 0 && (
                <p className={dialogStyles.createFileName} title={editor.label}>
                  {editor.label}
                </p>
              )}
            </BusinessSurface>
          </div>

          <div className={memoryFormStyles.formRow}>
            <span className={memoryFormStyles.formLabel}>{copy.rolesLabel}</span>
            <div className={styles.roleGrid}>
              {editor.roleOptions.map((role) => (
                <div key={role.id} className={styles.roleOption}>
                  <Checkbox checked={role.checked} size="sm" onCheckedChange={role.onChange} />
                  <span>{role.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className={styles.dialogHeaderRow}>
            <Badge variant={editor.enabled ? 'default' : 'outline'}>
              {editor.enabled ? copy.enabledLabel : copy.disabledLabel}
            </Badge>
            <Switch checked={editor.enabled} size="sm" onCheckedChange={editor.onEnabledChange} />
          </div>

          <div className={memoryFormStyles.formGrid}>
            <div className={memoryFormStyles.formRow}>
              <label className={memoryFormStyles.formLabel} htmlFor="skill-edit-name">
                {copy.nameLabel}
              </label>
              <Input
                id="skill-edit-name"
                size="sm"
                value={editor.label}
                placeholder={copy.namePlaceholder}
                onChange={(event) => editor.onLabelChange(event.target.value)}
              />
            </div>

            <div className={memoryFormStyles.formRow}>
              <label className={memoryFormStyles.formLabel} htmlFor="skill-edit-desc">
                {copy.descriptionLabel}
              </label>
              <Input
                id="skill-edit-desc"
                size="sm"
                value={editor.description}
                placeholder={copy.descriptionPlaceholder}
                onChange={(event) => editor.onDescriptionChange(event.target.value)}
              />
            </div>

            <div className={memoryFormStyles.formRow}>
              <label className={memoryFormStyles.formLabel} htmlFor="skill-edit-priority">
                {copy.priorityLabel}
              </label>
              <NumberInput
                id="skill-edit-priority"
                size="sm"
                min={0}
                max={999}
                value={editor.priority}
                onChange={editor.onPriorityChange}
              />
            </div>

            <div className={memoryFormStyles.formRow}>
              <span className={memoryFormStyles.formLabel}>{copy.rolesLabel}</span>
              <div className={styles.roleGrid}>
                {editor.roleOptions.map((role) => (
                  <div key={role.id} className={styles.roleOption}>
                    <Checkbox checked={role.checked} size="sm" onCheckedChange={role.onChange} />
                    <span>{role.label}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className={memoryFormStyles.formRow}>
              <label className={memoryFormStyles.formLabel} htmlFor="skill-edit-md">
                {copy.markdownLabel}
              </label>
              <Textarea
                id="skill-edit-md"
                className={styles.markdownTextarea}
                size="sm"
                value={editor.markdown}
                placeholder={copy.markdownPlaceholder}
                onChange={(event) => editor.onMarkdownChange(event.target.value)}
              />
            </div>
          </div>
        </>
      )}

      {editor.feedback && (
        <p
          className={cx(
            'dialogFeedback',
            editor.feedback.tone === 'success' ? 'feedbackSuccess' : 'feedbackError',
          )}
        >
          {editor.feedback.message}
        </p>
      )}
    </SettingsPanelDialog>
  )
}

export const SkillEditorDialog = memo(SkillEditorDialogImpl)
SkillEditorDialog.displayName = 'SkillEditorDialog'
