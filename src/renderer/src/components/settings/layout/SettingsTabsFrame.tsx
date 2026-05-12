import type { ReactElement, ReactNode } from 'react'
import { ScrollArea, Stack, Tabs, TabsList, TabsTrigger } from '@/components/ui'
import styles from '@/styles/components/settings/SettingsTabsFrame.module.css'

export interface SettingsTabItem {
  value: string
  label: string
}

export interface SettingsTabsFrameProps {
  title: ReactNode
  tabs: SettingsTabItem[]
  value: string
  onValueChange: (value: string) => void
  children: ReactNode
}

export function SettingsTabsFrame({
  title,
  tabs,
  value,
  onValueChange,
  children,
}: SettingsTabsFrameProps): ReactElement {
  return (
    <ScrollArea className={styles.root}>
      <Stack className={styles.inner} gap="md">
        <Tabs value={value} onValueChange={onValueChange}>
          <div className={styles.header}>
            <p className={styles.pageTitle}>{title}</p>
            <TabsList>
              {tabs.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value}>
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {children}
        </Tabs>
      </Stack>
    </ScrollArea>
  )
}
