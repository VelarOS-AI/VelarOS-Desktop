import '@shared/extensions'
import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { resolve } from 'path'
import { WorkspaceAgentSignalsCoordinator } from '../../../../../main/domain/workspace/agentSignals'
import { WorkspaceRootService } from '../../../../../main/domain/workspace'

test('WorkspaceAgentSignalsCoordinator returns null hints without active workspace root', () => {
  const coordinator = new WorkspaceAgentSignalsCoordinator(new WorkspaceRootService())
  coordinator.start()

  const hints = coordinator.consumeHintsForAgentTurn(
    { notifyExternalFilesystemTouches: () => {} },
    null,
    'session-test',
  )

  assert.equal(hints.workspaceFilesystemTouchHint, null)
  assert.equal(hints.workspaceActiveEditorHint, null)

  coordinator.dispose()
})

test('Workbench editor snapshots surface through consumeHintsForAgentTurn', () => {
  const coordinator = new WorkspaceAgentSignalsCoordinator(new WorkspaceRootService())
  coordinator.start()

  const root = resolve('/tmp/velaros-agent-signals-coordinator-test')
  coordinator.recordFromWorkbench({
    projectRoot: root,
    chatSessionId: 'sess-a',
    focusedRelativePath: 'src/file.ts',
    selection: { startLine: 2, endLine: 4, startColumn: 1, endColumn: 8 },
  })

  const hints = coordinator.consumeHintsForAgentTurn(
    { notifyExternalFilesystemTouches: () => {} },
    root,
    'sess-a',
  )

  assert.ok(hints.workspaceActiveEditorHint?.includes('src/file.ts'))
  assert.ok(hints.workspaceActiveEditorHint?.includes('2-4'))

  coordinator.dispose()
})

test('Workbench editor snapshots are isolated per chatSessionId', () => {
  const coordinator = new WorkspaceAgentSignalsCoordinator(new WorkspaceRootService())
  coordinator.start()

  const root = resolve('/tmp/velaros-agent-signals-session-split-test')
  coordinator.recordFromWorkbench({
    projectRoot: root,
    chatSessionId: 'sess-a',
    focusedRelativePath: 'only-a.ts',
    selection: null,
  })

  const wrongSession = coordinator.consumeHintsForAgentTurn(
    { notifyExternalFilesystemTouches: () => {} },
    root,
    'sess-b',
  )

  assert.equal(wrongSession.workspaceActiveEditorHint, null)

  const rightSession = coordinator.consumeHintsForAgentTurn(
    { notifyExternalFilesystemTouches: () => {} },
    root,
    'sess-a',
  )

  assert.ok(rightSession.workspaceActiveEditorHint?.includes('only-a.ts'))

  coordinator.dispose()
})
