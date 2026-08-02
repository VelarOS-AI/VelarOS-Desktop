import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsCard, SettingsRow } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import { ToolCatalogPanel } from '@components/business/tool'
import { useToolSettings } from '@hooks/settings/useToolSettings'

export function ToolSettingsPanel(): ReactElement {
  const { categories, stateMessage, permissionReview } = useToolSettings()

  return (
    <Stack gap="md">
      {permissionReview && (
        <SettingsCard>
          <SettingsRow title={permissionReview.title} description={permissionReview.description}>
            <Button size="sm" onClick={permissionReview.onConfirm}>
              {permissionReview.actionLabel}
            </Button>
          </SettingsRow>
        </SettingsCard>
      )}
      <ToolCatalogPanel categories={categories} stateMessage={stateMessage} />
    </Stack>
  )
}
