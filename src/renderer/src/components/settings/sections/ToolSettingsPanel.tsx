import type { ReactElement } from 'react'

import { ToolCatalogPanel } from '@components/business/tool'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { useToolSettings } from '@hooks/settings/useToolSettings'

export function ToolSettingsPanel(): ReactElement {
  const { categories, stateMessage } = useToolSettings()
  const { debugFeaturesEnabled } = useRendererPreferences()

  return (
    <ToolCatalogPanel
      categories={categories}
      stateMessage={stateMessage}
      showToolDescriptions={debugFeaturesEnabled}
    />
  )
}
