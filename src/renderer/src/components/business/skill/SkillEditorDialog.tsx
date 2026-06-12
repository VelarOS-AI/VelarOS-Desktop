import {
  type ChangeEvent,
  type DragEvent,
  memo,
  type ReactElement,
  useCallback,
  useId,
  useRef,
  useState,
} from 'react'
import { TrashIcon, UploadSimpleIcon } from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Badge } from '@velaros/ui/primitives/display/Badge'
import { Label } from '@velaros/ui/primitives/display/Label'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Checkbox } from '@velaros/ui/primitives/forms/Checkbox'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { NumberInput } from '@velaros/ui/primitives/forms/NumberInput'
import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'
import { Stack } from '@velaros/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'
import { BusinessSurface } from '@velaros/ui/product/layout/BusinessSurface'

import { StyleUtils } from '@utils/style/style.utils'

import type { SkillManagementEditorState, SkillManagementPanelCopy } from './SkillManagementPanel'

import dialogStyles from '@/styles/components/business/skill/SkillEditorDialog.module.css'
import styles from '@/styles/components/business/skill/SkillManagementPanel.module.css'
import memoryFormStyles from '@/styles/components/settings/memory/MemorySettingsPanel.module.css'

const cx = StyleUtils.bindCx(styles)

/** 文件选择器展示的文本类技能和配置来源，包含扩展名与常见媒体类型提示。 */
const SKILL_FILE_ACCEPT =
  '.md,.markdown,.txt,.yaml,.yml,.json,.toml,.xml,.ini,.conf,.cfg,.properties,.env,.editorconfig,' +
  'text/plain,text/markdown,text/yaml,text/x-yaml,application/x-yaml,application/json,application/toml'

const SKILL_FILE_STRIP_EXT =
  /\.(?:md|markdown|txt|yaml|yml|json|toml|xml|ini|conf|cfg|properties|env|editorconfig)$/i

function basenameLabel(fileName: string): string {
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? fileName
  const stripped = base.replace(SKILL_FILE_STRIP_EXT, '').trim()
  return !stripped.isEmpty ? stripped : base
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
  const description =
    editor.mode === 'creating' ? copy.createDialogDescription : copy.editorDialogDescription
  const fileInputRef = useRef<HTMLInputElement>(null)
  const fileInputId = useId()
  const [dragActive, setDragActive] = useState(false)

  const applyFile = useCallback(
    (file: File | undefined): void => {
      if (!file) return
      const reader = new FileReader()
      reader.onload = (): void => {
        const text = String(reader.result ?? '')
        editor.onMarkdownChange(text)
        editor.onLabelChange(basenameLabel(file.name))
      }
      reader.readAsText(file, 'UTF-8')
    },
    [editor]
  )

  const onInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>): void => {
      const file = event.target.files?.[0]
      applyFile(file)
      event.target.value = ''
    },
    [applyFile]
  )

  const onDrop = useCallback(
    (event: DragEvent<HTMLDivElement>): void => {
      event.preventDefault()
      setDragActive(false)
      const file = event.dataTransfer.files?.[0]
      applyFile(file)
    },
    [applyFile]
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
            <Button variant="outline" size="sm" onClick={editor.onDelete}>
              {copy.cancelLabel}
            </Button>
            <Button size="sm" onClick={editor.onSave}>
              {copy.saveLabel}
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" size="sm" onClick={editor.onDelete}>
              <TrashIcon size={15} />
              {copy.deleteLabel}
            </Button>
            <Button size="sm" onClick={editor.onSave}>
              {copy.saveLabel}
            </Button>
          </>
        )
      }
    >
      {isCreating ? (
        <Stack gap="lg" className={dialogStyles.formStackTop}>
          <Stack gap="sm" className={memoryFormStyles.memoryFormField}>
            <Label htmlFor={fileInputId}>{copy.createFileFieldLabel}</Label>
            <BusinessSurface
              variant="default"
              padded
              className={cx("createDropFlex", dragActive && "createDropActive")}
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
              <Input
                id={fileInputId}
                ref={fileInputRef}
                type="file"
                accept={SKILL_FILE_ACCEPT}
                variant="ghost"
                size="sm"
                className={dialogStyles.hiddenInput}
                aria-label={copy.createPickFile}
                onChange={onInputChange}
              />

              <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                <UploadSimpleIcon size={16} />
                {copy.createPickFile}
              </Button>
              <p className={dialogStyles.createDropHint}>{copy.createFileHint}</p>
              {!editor.markdown.trim().isEmpty && (
                <p className={dialogStyles.createFileName} title={editor.label}>
                  {editor.label}
                </p>
              )}
            </BusinessSurface>
          </Stack>

          <Stack gap="sm" className={memoryFormStyles.memoryFormField}>
            <Text>{copy.rolesLabel}</Text>
            <div className={styles.roleGrid}>
              {editor.roleOptions.map((role) => (
                <div key={role.id} className={styles.roleOption}>
                  <Checkbox checked={role.checked} size="sm" onCheckedChange={role.onChange} />
                  <Text>{role.label}</Text>
                </div>
              ))}
            </div>
          </Stack>
        </Stack>
      ) : (
        <>
          <div className={styles.dialogHeaderRow}>
            <Badge variant={editor.enabled ? 'default' : 'outline'}>
              {editor.enabled ? copy.enabledLabel : copy.disabledLabel}
            </Badge>
            <Switch checked={editor.enabled} size="sm" onCheckedChange={editor.onEnabledChange} />
          </div>

          <Stack gap="lg" className={dialogStyles.formStackTop}>
            <Stack gap="sm" className={memoryFormStyles.memoryFormField}>
              <Label htmlFor="skill-edit-name">{copy.nameLabel}</Label>
              <Input
                id="skill-edit-name"
                size="sm"
                value={editor.label}
                placeholder={copy.namePlaceholder}
                onChange={(event) => editor.onLabelChange(event.target.value)}
              />
            </Stack>

            <Stack gap="sm" className={memoryFormStyles.memoryFormField}>
              <Label htmlFor="skill-edit-desc">{copy.descriptionLabel}</Label>
              <Input
                id="skill-edit-desc"
                size="sm"
                value={editor.description}
                placeholder={copy.descriptionPlaceholder}
                onChange={(event) => editor.onDescriptionChange(event.target.value)}
              />
            </Stack>

            <Stack gap="sm" className={memoryFormStyles.memoryFormField}>
              <Label htmlFor="skill-edit-priority">{copy.priorityLabel}</Label>
              <NumberInput
                id="skill-edit-priority"
                size="sm"
                min={0}
                max={999}
                value={editor.priority}
                onChange={editor.onPriorityChange}
              />
            </Stack>

            <Stack gap="sm" className={memoryFormStyles.memoryFormField}>
              <Text>{copy.rolesLabel}</Text>
              <div className={styles.roleGrid}>
                {editor.roleOptions.map((role) => (
                  <div key={role.id} className={styles.roleOption}>
                    <Checkbox checked={role.checked} size="sm" onCheckedChange={role.onChange} />
                    <Text>{role.label}</Text>
                  </div>
                ))}
              </div>
            </Stack>

            <Stack gap="sm" className={memoryFormStyles.memoryFormField}>
              <Label htmlFor="skill-edit-md">{copy.markdownLabel}</Label>
              <Textarea
                id="skill-edit-md"
                className={styles.markdownTextarea}
                size="sm"
                value={editor.markdown}
                placeholder={copy.markdownPlaceholder}
                onChange={(event) => editor.onMarkdownChange(event.target.value)}
              />
            </Stack>
          </Stack>
        </>
      )}

      {editor.feedback && (
        <p
          className={cx(
            'dialogFeedback',
            editor.feedback.tone === 'success' ? 'feedbackSuccess' : 'feedbackError'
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
