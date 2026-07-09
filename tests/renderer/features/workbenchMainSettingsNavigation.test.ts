import { describe, expect, mock, test } from 'bun:test'

import { buildMainSettingsWindowRoute } from '../../../packages/ipc/src/appSettingsWindowRoute'
import { createWorkbenchMainSettingsLocationOpener } from '../../../src/renderer/src/features/workbench/models/navigation/workbenchMainSettingsNavigation'

describe('workbench main settings navigation', () => {
  test('builds a main-window settings deep link for model provider setup', () => {
    expect(
      buildMainSettingsWindowRoute({
        tab: 'model',
        focus: 'provider',
        request: 12345,
      })
    ).toBe('/settings?tab=model&focus=provider&request=12345')
  })

  test('delegates workbench settings actions to the main-window app IPC', () => {
    const openSettingsWindow = mock(async () => undefined)
    const openSettingsLocation = createWorkbenchMainSettingsLocationOpener(
      { openSettingsWindow },
      () => 67890
    )

    openSettingsLocation('model', 'provider')

    expect(openSettingsWindow).toHaveBeenCalledTimes(1)
    expect(openSettingsWindow).toHaveBeenCalledWith({
      tab: 'model',
      focus: 'provider',
      request: 67890,
    })
  })
})
