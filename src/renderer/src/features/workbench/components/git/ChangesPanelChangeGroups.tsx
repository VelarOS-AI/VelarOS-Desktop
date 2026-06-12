import { memo, type ReactElement } from 'react'
import {
  ArrowCounterClockwiseIcon,
  CheckIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'

import type { WorkspaceGitFileAction } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'

import {
  WORKBENCH_GIT_CHANGE_GROUPS,
  workbenchGitChangeGroupLabel,
  workbenchGitChangeStatusTitle,
} from '@/features/workbench/models/git/changesPanel.model'
import {
  getWorkbenchGitChangeDisplayPath,
  getWorkbenchGitChangeItemTone,
  type WorkbenchGitChangeItem,
} from '@/features/workbench/models/git/workbenchGitModel'
import type { I18nContextValue } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export interface ChangesPanelChangeGroupsProps {
  changeItems: WorkbenchGitChangeItem[]
  selectedItem: Nullable<WorkbenchGitChangeItem>
  t: I18nContextValue['t']
  pendingFileAction: Nullable<string>
  onOpenChange: (item: WorkbenchGitChangeItem) => void
  onFileAction: (item: WorkbenchGitChangeItem, action: WorkspaceGitFileAction) => void
}

export const ChangesPanelChangeGroups = memo(function ChangesPanelChangeGroups({
  changeItems,
  selectedItem,
  t,
  pendingFileAction,
  onOpenChange,
  onFileAction,
}: ChangesPanelChangeGroupsProps): ReactElement {
  return (
    <>
      {WORKBENCH_GIT_CHANGE_GROUPS.map((group) => {
        const items = changeItems.filter((item) => item.group === group)
        if (items.isEmpty) return null

        return (
          <section key={group} className={styles.gitChangeGroup}>
            <Paragraph spacing="none" tone="muted" className={styles.gitChangeGroupTitle}>
              {workbenchGitChangeGroupLabel(group, t)}
              <Text>{items.length}</Text>
            </Paragraph>
            <div className={styles.gitChangeList}>
              {items.map((item) => {
                const displayPath = getWorkbenchGitChangeDisplayPath(item)
                return (
                  <div
                    key={`${item.group}:${item.path}:${item.statusCode}`}
                    className={styles.gitChangeItem}
                    data-git-tone={getWorkbenchGitChangeItemTone(item)}
                    data-active={selectedItem?.path === item.path ? 'true' : 'false'}
                    title={workbenchGitChangeStatusTitle(item)}
                  >
                    <Button
                      variant="ghost"
                      size="block"
                      className={styles.gitChangeMain}
                      onClick={() => onOpenChange(item)}
                    >
                      <FileTypeIcon fileName={item.path} size={15} />
                      <span className={styles.gitChangeCopy}>
                        <Text truncate className={styles.gitChangeName}>
                          {item.fileName}
                        </Text>
                        <Text truncate tone="caption" className={styles.gitChangePath}>
                          {displayPath}
                        </Text>
                      </span>
                      <Text tone="caption" className={styles.gitChangeStatus}>
                        {item.statusCode}
                      </Text>
                    </Button>
                    <span className={styles.gitChangeActions}>
                      {item.group === 'staged' ? (
                        <IconButton
                          size="icon-sm"
                          label={t('workbench.gitUnstageFile')}
                          title={t('workbench.gitUnstageFile')}
                          disabled={!!pendingFileAction}
                          onClick={(event) => {
                            event.stopPropagation()
                            void onFileAction(item, 'unstage')
                          }}
                        >
                          {pendingFileAction === `unstage:${item.path}` ? (
                            <SpinnerGapIcon size={12} className={styles.spinIcon} />
                          ) : (
                            <ArrowCounterClockwiseIcon size={12} />
                          )}
                        </IconButton>
                      ) : (
                        <IconButton
                          size="icon-sm"
                          label={t('workbench.gitStageFile')}
                          title={t('workbench.gitStageFile')}
                          disabled={!!pendingFileAction}
                          onClick={(event) => {
                            event.stopPropagation()
                            void onFileAction(item, 'stage')
                          }}
                        >
                          {pendingFileAction === `stage:${item.path}` ? (
                            <SpinnerGapIcon size={12} className={styles.spinIcon} />
                          ) : (
                            <CheckIcon size={12} />
                          )}
                        </IconButton>
                      )}
                      <IconButton
                        size="icon-sm"
                        label={t('workbench.gitDiscardFile')}
                        title={t('workbench.gitDiscardFile')}
                        disabled={!!pendingFileAction}
                        onClick={(event) => {
                          event.stopPropagation()
                          void onFileAction(item, 'discard')
                        }}
                      >
                        {pendingFileAction === `discard:${item.path}` ? (
                          <SpinnerGapIcon size={12} className={styles.spinIcon} />
                        ) : (
                          <WarningCircleIcon size={12} />
                        )}
                      </IconButton>
                    </span>
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}
    </>
  )
})
