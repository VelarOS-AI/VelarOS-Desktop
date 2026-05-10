import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { AppError } from '../../../../shared/error'
import {
  WorkspaceInternalDirectoryNames,
  WorkspaceInternalEntryNames,
} from '../../../../shared/constants/workspaceVisibility'
import { WorkspacePathHelper } from '../../../../main/storage/workspace/utils/WorkspacePathHelper'

function createHelper(
  rootPath = '/tmp/vela-session-root',
  canAccessOutsideRoot = false
): WorkspacePathHelper {
  return new WorkspacePathHelper({
    getExecutionRootPath: () => rootPath,
    getSessionRootPath: () => '/tmp/vela-session-root',
    canAccessOutsideRoot: () => canAccessOutsideRoot,
  } as never)
}

test('WorkspacePathHelper blocks internal payload files from model-visible paths', () => {
  const helper = createHelper()

  assert.throws(
    () => helper.assertPathIsModelVisible(WorkspaceInternalEntryNames.CHAT_SESSION_PAYLOADS),
    (error: unknown) =>
      error instanceof AppError
      && error.code === 'PERMISSION'
      && error.message.includes('内部保留工作区')
  )

  assert.throws(
    () =>
      helper.assertPathIsModelVisible(
        join('/tmp/vela-session-root', WorkspaceInternalEntryNames.CHAT_SESSION_PAYLOADS)
      ),
    (error: unknown) =>
      error instanceof AppError
      && error.code === 'PERMISSION'
  )
})

test('WorkspacePathHelper keeps normal workspace files model-visible', () => {
  const helper = createHelper()
  assert.doesNotThrow(() => helper.assertPathIsModelVisible('src/index.ts'))
})

test('WorkspacePathHelper tolerates common model path prefixes and unicode spaces', () => {
  const helper = createHelper()

  assert.equal(
    helper.resolveWithinRoot('@src/index.ts'),
    join('/tmp/vela-session-root', 'src/index.ts')
  )
  assert.equal(
    helper.resolveWithinRoot('src/hello\u00A0world.ts'),
    join('/tmp/vela-session-root', 'src/hello world.ts')
  )
})

test('WorkspacePathHelper expands home-relative paths before permission checks', () => {
  const helper = createHelper(homedir())

  assert.equal(helper.resolveWithinRoot('~/notes.txt'), join(homedir(), 'notes.txt'))
})

test('WorkspacePathHelper blocks internal browser workspaces from normal session roots', () => {
  const helper = createHelper()

  assert.throws(
    () =>
      helper.assertPathIsModelVisible(
        join(
          '/tmp/vela-session-root',
          WorkspaceInternalDirectoryNames.BROWSER_WORKSPACES,
          'docs-openai-com-a1b2c3d4',
          'recipe.json'
        )
      ),
    (error: unknown) =>
      error instanceof AppError
      && error.code === 'PERMISSION'
      && error.message.includes('内部保留工作区')
  )
})

test('WorkspacePathHelper allows files inside an active browser workspace root', () => {
  const browserRoot = join(
    '/tmp/vela-session-root',
    WorkspaceInternalDirectoryNames.BROWSER_WORKSPACES,
    'docs-openai-com-a1b2c3d4'
  )
  const helper = createHelper(browserRoot)

  assert.doesNotThrow(() => helper.assertPathIsModelVisible('recipe.json'))
  assert.doesNotThrow(() => helper.assertPathIsModelVisible('artifacts/page-1/dom.json'))
})

test('WorkspacePathHelper blocks browser workspace command references from normal roots', () => {
  const helper = createHelper('/tmp/vela-session-root')

  assert.throws(
    () => helper.assertCommandIsModelVisible('ls .velaros-browser/docs-openai-com-a1b2c3d4'),
    (error: unknown) =>
      error instanceof AppError
      && error.code === 'PERMISSION'
      && error.message.includes('.velaros-browser')
  )
})

test('WorkspacePathHelper allows browser workspace command references when a browser root is active', () => {
  const browserRoot = join(
    '/tmp/vela-session-root',
    WorkspaceInternalDirectoryNames.BROWSER_WORKSPACES,
    'docs-openai-com-a1b2c3d4'
  )
  const helper = createHelper(browserRoot)

  assert.doesNotThrow(() =>
    helper.assertCommandIsModelVisible('ls .velaros-browser/docs-openai-com-a1b2c3d4')
  )
})

test('WorkspacePathHelper blocks paths that escape the active workspace root', () => {
  const helper = createHelper('/tmp/vela-session-root')

  assert.throws(
    () => helper.resolveWithinRoot('../outside.txt'),
    (error: unknown) =>
      error instanceof AppError
      && error.code === 'PERMISSION'
      && error.message.includes('超出工作区范围')
  )
})
