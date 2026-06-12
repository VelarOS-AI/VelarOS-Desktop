import { memo, type ReactElement, useMemo } from 'react'

import { Badge } from '@velaros/ui/primitives/display/Badge'
import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { type DataTableColumn, type DataTablePaginationConfig } from '@velaros/ui/primitives/layout/DataTable'
import { Stack } from '@velaros/ui/primitives/layout/Stack'
import { BusinessDataTable } from '@velaros/ui/product/layout/BusinessDataTable'

import { useSettingsTabTableViewportLayout } from '@hooks/settings/useSettingsTabTableViewportLayout'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import { SkillEditorDialog } from './SkillEditorDialog'

import memoryListStyles from '@/styles/components/business/memory/MemoryRecordList.module.css'
import styles from '@/styles/components/business/skill/SkillManagementPanel.module.css'

export interface SkillManagementPanelCopy {
  emptyLabel: string
  tableColumnSkill: string
  tableColumnRoles: string
  tableColumnPriority: string
  tableColumnState: string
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
  createDialogDescription: string
  editorDialogDescription: string
  createPickFile: string
  createFileHint: string
  createFileFieldLabel: string
  deleteLabel: string
  cancelLabel: string
  saveLabel: string
}

export interface SkillManagementListItem {
  id: string
  label: string
  description: string
  meta: string
  priority: number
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
  feedback?: LooseOptional<SkillManagementFeedback>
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
  editorOpen: boolean
  tablePagination: DataTablePaginationConfig
  onEditorOpenChange: (open: boolean) => void
}

const cx = StyleUtils.bindCx(styles)

function SkillManagementPanelImpl({
  className,
  copy,
  items,
  editor,
  editorOpen,
  tablePagination,
  onEditorOpenChange,
}: SkillManagementPanelProps): ReactElement {
  const { locale } = useI18n()
  const viewportLayout = useSettingsTabTableViewportLayout()
  const tableBodyMaxHeightPx = Math.max(200, viewportLayout.bodyScrollMaxHeightPx)

  const columns = useMemo<Array<DataTableColumn<SkillManagementListItem>>>(
    () => [
      {
        key: 'skill',
        title: copy.tableColumnSkill,
        width: '38%',
        minWidth: 88,
        ellipsis: true,
        sortable: true,
        sorter: (a, b) => a.label.localeCompare(b.label, locale, { sensitivity: 'base' }),
        render: (item) => (
          <div className={memoryListStyles.cellStack}>
            <p className={memoryListStyles.cellTitle}>{item.label}</p>
            <p className={memoryListStyles.cellSummary}>
              {item.description.trim() ? (
                item.description
              ) : (
                <span className={memoryListStyles.cellMuted}>—</span>
              )}
            </p>
          </div>
        ),
      },
      {
        key: 'roles',
        title: copy.tableColumnRoles,
        width: '34%',
        minWidth: 120,
        ellipsis: true,
        render: (item) =>
          item.meta.trim() ? (
            <p className={memoryListStyles.cellSummary}>{item.meta}</p>
          ) : (
            <span className={memoryListStyles.cellMuted}>—</span>
          ),
      },
      {
        key: 'priority',
        title: copy.tableColumnPriority,
        width: '12%',
        minWidth: 68,
        align: 'left',
        sortable: true,
        defaultSortOrder: 'desc',
        sorter: (a, b) => a.priority - b.priority,
        render: (item) => (
          <div className={memoryListStyles.footerStack}>
            <span className={cx("footerLine", "priorityTabular")}>
              {item.priority}
            </span>
          </div>
        ),
      },
      {
        key: 'state',
        title: copy.tableColumnState,
        width: '16%',
        minWidth: 120,
        align: 'right',
        render: (item) => (
          <div
            className={styles.switchCell}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
            role="presentation"
          >
            <Stack gap="xs" align="end">
              <Badge variant={item.enabled ? 'default' : 'outline'}>
                {item.enabled ? copy.enabledLabel : copy.disabledLabel}
              </Badge>
              <Switch checked={item.enabled} size="sm" onCheckedChange={item.onEnabledChange} />
            </Stack>
          </div>
        ),
      },
    ],
    [copy, locale]
  )

  return (
    <div data-business-skill-management-panel className={cx('root', className)}>
      <div className={styles.tableRegion} style={viewportLayout.tableRegionStyle}>
        <div
          className={cx("root", "rootFill", "tableFlexFill")}
        >
          <BusinessDataTable
            columns={columns}
            data={items}
            getRowKey={(item) => item.id}
            emptySlot={copy.emptyLabel}
            selectedRowKey={items.find((item) => item.selected)?.id}
            onRowClick={(item) => item.onSelect()}
            defaultSort={{ columnKey: 'priority', order: 'desc' }}
            size="sm"
            borderless
            scrollableBody
            bodyMaxHeight={tableBodyMaxHeightPx}
            pagination={tablePagination}
          />
        </div>
      </div>

      <SkillEditorDialog
        open={editorOpen}
        copy={copy}
        editor={editor}
        onOpenChange={onEditorOpenChange}
      />
    </div>
  )
}

export const SkillManagementPanel = memo(SkillManagementPanelImpl)
SkillManagementPanel.displayName = 'SkillManagementPanel'
