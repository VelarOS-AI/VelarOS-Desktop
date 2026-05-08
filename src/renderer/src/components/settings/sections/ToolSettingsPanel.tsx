import type { ReactElement } from 'react'
import { ToolCatalogPanel } from '@/components/business/tool'
import { useToolSettings } from '@/hooks/settings/tool/useToolSettings'

export function ToolSettingsPanel(): ReactElement {
  const { categories, stateMessage } = useToolSettings()

  return <ToolCatalogPanel categories={categories} stateMessage={stateMessage} />
}
