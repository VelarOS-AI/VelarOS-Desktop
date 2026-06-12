import { FileIcon, XIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { FileTypeIcon } from '@velaros/ui/primitives/display/FileTypeIcon'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Title } from '@velaros/ui/primitives/display/Title'

import { WorkbenchLightFilePanel } from '@/features/workbench/components/editor/WorkbenchLightFilePanel'
import type { LightEditorPageModel } from '@/features/workbench/hooks/useLightEditorPageModel'
import { fileNameFromPath } from '@/features/workbench/models/lightEditorModel'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

export function LightEditorPagePresentation({
  tabs,
  activeTab,
  loadingPaths,
  t,
  setActiveTabId,
  closeTab,
  updateActiveTabContent,
  saveActiveTab,
}: LightEditorPageModel): ReactElement {
  return (
    <main className={styles.lightWindowRoot}>
      <header className={styles.lightWindowHeader}>
        <div className={styles.lightWindowTitleGroup}>
          <FileIcon size={17} />
          <Title level={5} className={styles.lightWindowTitle}>
            {t('workbench.lightWindowTitle')}
          </Title>
        </div>
      </header>
      <div
        className={styles.lightWindowTabBar}
        role="tablist"
        aria-label={t('workbench.openFiles')}
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTab?.id
          return (
            <div
              key={tab.id}
              className={styles.lightWindowTab}
              data-active={active ? 'true' : 'false'}
            >
              <Button
                variant="ghost"
                size="block"
                className={styles.lightWindowTabMain}
                title={tab.sourceLabel ?? tab.path}
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTabId(tab.id)}
              >
                <FileTypeIcon fileName={tab.path} size={13} />
                <Text truncate>{tab.path}</Text>
              </Button>
              <IconButton
                size="icon-sm"
                className={styles.lightWindowTabClose}
                title={t('workbench.closeEditorTab')}
                label={t('workbench.closeEditorTab')}
                onClick={() => closeTab(tab.id)}
              >
                <XIcon size={12} />
              </IconButton>
            </div>
          )
        })}
        {[...loadingPaths].map((path) => (
          <div key={path} className={styles.lightWindowTab} data-active="true">
            <div className={styles.lightWindowTabMain}>
              <FileTypeIcon fileName={path} size={13} />
              <Text truncate>{fileNameFromPath(path)}</Text>
            </div>
          </div>
        ))}
      </div>
      {activeTab ? (
        <WorkbenchLightFilePanel
          tab={activeTab}
          onContentChange={updateActiveTabContent}
          onSave={() => void saveActiveTab()}
        />
      ) : (
        <section className={styles.lightWindowEmpty}>
          <FileIcon size={30} />
          <Title level={5}>{t('workbench.lightEmptyTitle')}</Title>
          <Text tone="secondary">{t('workbench.lightEmptyDescription')}</Text>
        </section>
      )}
    </main>
  )
}
