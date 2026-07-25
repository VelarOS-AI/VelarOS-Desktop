import { ScrollArea } from '@velaros-ai/ui/primitives/layout/ScrollArea'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { Tabs, TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'
import type { ReactElement, ReactNode } from 'react'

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
        <Tabs value={value} onValueChange={onValueChange} data-tour-id="settings-navigation">
          <header className={styles.header}>
            <h1 className={styles.pageTitle}>{title}</h1>
            <TabsList className={styles.tabsList}>
              {tabs.map((tab) => (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  data-tour-id={`settings-tab-${tab.value}`}
                >
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </header>
          {children}
        </Tabs>
      </Stack>
    </ScrollArea>
  )
}
