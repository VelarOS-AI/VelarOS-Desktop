import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { WorkspaceAgentSignalsStore } from './Store'

void describe('WorkspaceAgentSignalsStore editor context', () => {
  void it('只把当前界面文件作为轻量锚点，不累计焦点和选区事件', () => {
    const store = new WorkspaceAgentSignalsStore()
    const sessionId = 'workbench-session'
    const rootPath = '/workspace/project'

    store.recordEditorSnapshot(sessionId, rootPath, {
      focusedRelativePath: 'src/first.ts',
      selection: { startLine: 2, endLine: 6 },
    })
    store.recordEditorSnapshot(sessionId, rootPath, {
      focusedRelativePath: 'src/second.ts',
    })

    const editorFocusDeltas = store.peekTurnContextDeltas('workspace.editor-focus', sessionId, {
      afterSeq: 0,
      generation: null,
    }).deltas
    const editorSelectionDeltas = store.peekTurnContextDeltas(
      'workspace.editor-selection',
      sessionId,
      {
        afterSeq: 0,
        generation: null,
      }
    ).deltas

    assert.deepEqual(editorFocusDeltas, [])
    assert.deepEqual(editorSelectionDeltas, [])
    assert.deepEqual(
      store.buildTurnContextEditorAnchors(sessionId, 'workspace.editor-selection'),
      []
    )
    assert.deepEqual(store.buildTurnContextEditorAnchors(sessionId, 'workspace.editor-focus'), [
      {
        sourceId: 'workspace.editor-focus',
        key: 'editor-focus',
        text: '当前界面文件路径索引：src/second.ts（仅供需要时定位，不代表用户正在询问此文件）',
      },
    ])
  })

  void it('当前界面没有文件时不提供路径锚点', () => {
    const store = new WorkspaceAgentSignalsStore()
    const sessionId = 'workbench-session'
    const rootPath = '/workspace/project'

    store.recordEditorSnapshot(sessionId, rootPath, {
      focusedRelativePath: 'src/current.ts',
    })
    store.recordEditorSnapshot(sessionId, rootPath, {
      focusedRelativePath: null,
    })

    assert.deepEqual(store.buildTurnContextEditorAnchors(sessionId, 'workspace.editor-focus'), [])
  })
})
