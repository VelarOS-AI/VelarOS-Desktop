import type { ReactElement, ReactNode } from 'react'

import { ScrollArea } from '@velaros-ai/ui/primitives/layout/ScrollArea'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { Tabs } from '@velaros-ai/ui/primitives/layout/Tabs'

import { PageTabsHeader } from '@/components/shell/PageTabsHeader'

import styles from '@/styles/components/settings/SettingsTabsFrame.module.css'

interface SettingsTabItem {
  value: string
  label: string
}

interface SettingsTabsFrameProps {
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
          <PageTabsHeader
            title={title}
            tabs={tabs.map((tab) => ({ ...tab, tourId: `settings-tab-${tab.value}` }))}
          />
          {children}
        </Tabs>
      </Stack>
    </ScrollArea>
  )
}
