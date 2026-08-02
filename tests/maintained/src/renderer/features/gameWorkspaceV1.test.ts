import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { ToolRenderRegistry } from '@velaros-ai/ui/conversation'
import { GameToolNames } from '@velaros-ai/game/contracts'

import { WorkspaceSpaceKind } from '../../../../../apps/desktop/src/shared/capabilities/DesktopCapabilityScopes'
import { resolveChatSpaceSwitcherItems } from '../../../../../apps/desktop/src/renderer/src/features/chat/surfaces/chatSpaceSwitcherModel'
import { isGameModActive } from '../../../../../apps/desktop/src/renderer/src/features/game/gameModActivation'
import { syncGameToolCardRegistrations } from '../../../../../apps/desktop/src/renderer/src/features/game/gameToolCardChannel'

const BaseWorkspace = {
  activeBrowserSiteContext: null,
  activeRootEntry: null,
  browserSiteUrls: [],
  isBrowserStartPageActive: false,
  isMutating: false,
  isSystemWorkspaceActive: true,
  projectRoots: [],
}

void describe('game workspace V1 renderer gates', () => {
  void test('keeps the fourth switcher segment absent until the bundled mod is active', () => {
    const disabledOverview = {
      packs: [{ id: 'velaros.game', enabled: false, status: 'inactive' }],
    } as never
    const activeOverview = {
      packs: [{ id: 'velaros.game', enabled: true, status: 'active' }],
    } as never

    assert.equal(isGameModActive(disabledOverview), false)
    assert.equal(isGameModActive(activeOverview), true)

    const baseInput = {
      t: (key: string) => key,
      workspace: BaseWorkspace,
    }
    const disabledItems = resolveChatSpaceSwitcherItems(baseInput)
    const activeItems = resolveChatSpaceSwitcherItems({
      ...baseInput,
      enabledGatedSpaces: [WorkspaceSpaceKind.Game],
    })

    assert.deepEqual(
      disabledItems.map((item) => item.space),
      [WorkspaceSpaceKind.System, WorkspaceSpaceKind.Project, WorkspaceSpaceKind.Browser]
    )
    assert.deepEqual(
      activeItems.map((item) => item.space),
      [
        WorkspaceSpaceKind.System,
        WorkspaceSpaceKind.Project,
        WorkspaceSpaceKind.Browser,
        WorkspaceSpaceKind.Game,
      ]
    )
  })

  void test('installs all six dedicated cards and removes only those owned registrations', () => {
    syncGameToolCardRegistrations(false)
    assert.equal(
      GameToolNames.some((name) => ToolRenderRegistry.has(name)),
      false
    )

    syncGameToolCardRegistrations(true)
    assert.equal(
      GameToolNames.every((name) => ToolRenderRegistry.has(name)),
      true
    )

    syncGameToolCardRegistrations(false)
    assert.equal(
      GameToolNames.some((name) => ToolRenderRegistry.has(name)),
      false
    )
  })
})
