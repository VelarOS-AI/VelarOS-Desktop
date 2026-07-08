import { describe, expect, test } from 'bun:test'

import {
  takeWorkbenchChatDraftHandoff,
  writeWorkbenchChatDraftHandoff,
} from '../../renderer/src/features/workbench/models/actions/workbenchChatDraftHandoff'

class MemoryStorage implements Pick<Storage, 'getItem' | 'removeItem' | 'setItem'> {
  private readonly values = new Map<string, string>()

  public getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  public removeItem(key: string): void {
    this.values.delete(key)
  }

  public setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

describe('workbench chat draft handoff', () => {
  test('preserves the owning workbench project root for scoped chat routing', () => {
    const storage = new MemoryStorage()

    const handoff = writeWorkbenchChatDraftHandoff(
      'Inspect this project',
      'action-run-1',
      {
        agentSurfaceId: 'workbench-ai',
        projectRoot: '/Users/mac/WebstormProjects/velar-ask/',
      },
      storage
    )

    expect(handoff?.agentSurfaceId).toBe('workbench-ai')
    expect(handoff?.projectRoot).toBe('/Users/mac/WebstormProjects/velar-ask')

    const restored = takeWorkbenchChatDraftHandoff(Date.now(), 60_000, storage)
    expect(restored?.agentSurfaceId).toBe('workbench-ai')
    expect(restored?.projectRoot).toBe('/Users/mac/WebstormProjects/velar-ask')
  })
})
