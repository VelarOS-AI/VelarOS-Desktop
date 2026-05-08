import { memo, type ReactElement } from 'react'
import { PlusIcon, Trash2Icon } from 'lucide-react'
import {
  Badge,
  Button,
  Checkbox,
  Input,
  NumberInput,
  SettingsCard,
  Stack,
  Switch,
  Textarea,
} from '@/components/ui'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/business/skill/SkillManagementPanel.module.css'

export interface SkillManagementPanelCopy {
  createLabel: string
  listTitle: string
  listMeta: string
  emptyLabel: string
  editorTitle: string
  newTitle: string
  enabledLabel: string
  disabledLabel: string
  nameLabel: string
  namePlaceholder: string
  descriptionLabel: string
  descriptionPlaceholder: string
  priorityLabel: string
  rolesLabel: string
  markdownLabel: string
  markdownPlaceholder: string
  deleteLabel: string
  cancelLabel: string
  saveLabel: string
}

export interface SkillManagementListItem {
  id: string
  label: string
  meta: string
  enabled: boolean
  selected: boolean
  onSelect: () => void
  onEnabledChange: (enabled: boolean) => void
}

export interface SkillManagementRoleOption {
  id: string
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}

export interface SkillManagementFeedback {
  tone: 'success' | 'error'
  message: string
}

export interface SkillManagementEditorState {
  mode: 'existing' | 'creating'
  enabled: boolean
  label: string
  description: string
  priority: number
  markdown: string
  roleOptions: SkillManagementRoleOption[]
  feedback?: SkillManagementFeedback | null
  onEnabledChange: (enabled: boolean) => void
  onLabelChange: (value: string) => void
  onDescriptionChange: (value: string) => void
  onPriorityChange: (value: number) => void
  onMarkdownChange: (value: string) => void
  onDelete: () => void
  onSave: () => void
}

export interface SkillManagementPanelProps {
  className?: string
  copy: SkillManagementPanelCopy
  items: SkillManagementListItem[]
  editor: SkillManagementEditorState
  onCreate: () => void
}

const cx = StyleUtils.bindCx(styles)

function SkillManagementPanelImpl({
  className,
  copy,
  items,
  editor,
  onCreate,
}: SkillManagementPanelProps): ReactElement {
  return (
    <Stack data-business-skill-management-panel className={className} gap="md">
      <div className={styles.toolbar}>
        <Button size="sm" onClick={onCreate}>
          <PlusIcon size={16} />
          {copy.createLabel}
        </Button>
      </div>

      <div className={styles.grid}>
        <SettingsCard className={styles.listCard}>
          <div className={styles.cardHeader}>
            <p className={styles.cardTitle}>{copy.listTitle}</p>
            <span className={styles.cardMeta}>{copy.listMeta}</span>
          </div>

          {items.length ? (
            <div className={styles.list}>
              {items.map((item) => (
                <div key={item.id} className={cx('listItem', item.selected && 'listItemActive')}>
                  <button type="button" className={styles.listSelect} onClick={item.onSelect}>
                    <div className={styles.listItemCopy}>
                      <div className={styles.listItemHeader}>
                        <p className={styles.listItemTitle}>{item.label}</p>
                        <Badge variant={item.enabled ? 'default' : 'outline'}>
                          {item.enabled ? copy.enabledLabel : copy.disabledLabel}
                        </Badge>
                      </div>
                      <p className={styles.listItemMeta}>{item.meta}</p>
                    </div>
                  </button>
                  <Switch checked={item.enabled} size="sm" onCheckedChange={item.onEnabledChange} />
                </div>
              ))}
            </div>
          ) : (
            <div className={styles.empty}>{copy.emptyLabel}</div>
          )}
        </SettingsCard>

        <SettingsCard className={styles.editorCard}>
          <div className={styles.editorHeader}>
            <div className={styles.editorTitleWrap}>
              <p className={styles.cardTitle}>
                {editor.mode === 'creating' ? copy.newTitle : copy.editorTitle}
              </p>
              <Badge variant={editor.enabled ? 'default' : 'outline'}>
                {editor.enabled ? copy.enabledLabel : copy.disabledLabel}
              </Badge>
            </div>
            <Switch checked={editor.enabled} size="sm" onCheckedChange={editor.onEnabledChange} />
          </div>

          <div className={styles.form}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>{copy.nameLabel}</span>
              <Input
                size="sm"
                value={editor.label}
                placeholder={copy.namePlaceholder}
                onChange={(event) => editor.onLabelChange(event.target.value)}
              />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>{copy.descriptionLabel}</span>
              <Input
                size="sm"
                value={editor.description}
                placeholder={copy.descriptionPlaceholder}
                onChange={(event) => editor.onDescriptionChange(event.target.value)}
              />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>{copy.priorityLabel}</span>
              <NumberInput
                size="sm"
                min={0}
                max={999}
                value={editor.priority}
                onChange={editor.onPriorityChange}
              />
            </label>

            <div className={styles.field}>
              <span className={styles.fieldLabel}>{copy.rolesLabel}</span>
              <div className={styles.roleGrid}>
                {editor.roleOptions.map((role) => (
                  <div key={role.id} className={styles.roleOption}>
                    <Checkbox checked={role.checked} size="sm" onCheckedChange={role.onChange} />
                    <span>{role.label}</span>
                  </div>
                ))}
              </div>
            </div>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>{copy.markdownLabel}</span>
              <Textarea
                className={styles.markdownTextarea}
                size="sm"
                value={editor.markdown}
                placeholder={copy.markdownPlaceholder}
                onChange={(event) => editor.onMarkdownChange(event.target.value)}
              />
            </label>
          </div>

          <div className={styles.actions}>
            <Button variant="outline" size="sm" onClick={editor.onDelete}>
              <Trash2Icon size={15} />
              {editor.mode === 'creating' ? copy.cancelLabel : copy.deleteLabel}
            </Button>
            <Button size="sm" onClick={editor.onSave}>
              {copy.saveLabel}
            </Button>
          </div>

          {editor.feedback && (
            <p
              className={cx(
                'feedback',
                editor.feedback.tone === 'success' ? 'feedbackSuccess' : 'feedbackError'
              )}
            >
              {editor.feedback.message}
            </p>
          )}
        </SettingsCard>
      </div>
    </Stack>
  )
}

export const SkillManagementPanel = memo(SkillManagementPanelImpl)
SkillManagementPanel.displayName = 'SkillManagementPanel'
