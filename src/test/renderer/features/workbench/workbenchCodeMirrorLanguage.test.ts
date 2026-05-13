import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { resolveWorkbenchCodeMirrorLanguage } from '../../../../renderer/src/features/workbench/models/editor/workbenchCodeMirrorLanguage'

test('workbench CodeMirror language requires a plugin before it is downloaded', () => {
  const support = resolveWorkbenchCodeMirrorLanguage('src/example.ts', 'TypeScript')

  assert.equal(support.mode, 'plugin-required')
  assert.equal(support.plugin?.id, 'typescript-javascript')
  assert.deepEqual(support.extension, [])
})

test('workbench CodeMirror language enables TypeScript after downloading the plugin', () => {
  const support = resolveWorkbenchCodeMirrorLanguage(
    'src/example.ts',
    'TypeScript',
    new Set(['typescript-javascript'])
  )

  assert.equal(support.mode, 'plugin-installed')
  assert.equal(support.plugin?.id, 'typescript-javascript')
  assert.equal(Array.isArray(support.extension), false)
})

test('workbench CodeMirror language enables web files after downloading the plugin', () => {
  const cssSupport = resolveWorkbenchCodeMirrorLanguage(
    'src/styles/app.css',
    'CSS',
    new Set(['web'])
  )
  const htmlSupport = resolveWorkbenchCodeMirrorLanguage('src/index.html', 'HTML', new Set(['web']))

  assert.equal(cssSupport.mode, 'plugin-installed')
  assert.equal(cssSupport.plugin?.id, 'web')
  assert.equal(Array.isArray(cssSupport.extension), false)
  assert.equal(htmlSupport.mode, 'plugin-installed')
  assert.equal(htmlSupport.plugin?.id, 'web')
  assert.equal(Array.isArray(htmlSupport.extension), false)
})

test('workbench CodeMirror language enables secondary language plugins after download', () => {
  assert.equal(
    resolveWorkbenchCodeMirrorLanguage('scripts/check.py', 'Python', new Set(['python'])).mode,
    'plugin-installed'
  )
  assert.equal(
    resolveWorkbenchCodeMirrorLanguage('src/Main.java', 'Java', new Set(['java'])).mode,
    'plugin-installed'
  )
  assert.equal(
    resolveWorkbenchCodeMirrorLanguage('src/native.cpp', 'C++', new Set(['cpp'])).mode,
    'plugin-installed'
  )
  assert.equal(
    resolveWorkbenchCodeMirrorLanguage('cmd/server.go', 'Go', new Set(['go'])).mode,
    'plugin-installed'
  )
  assert.equal(
    resolveWorkbenchCodeMirrorLanguage('src/lib.rs', 'Rust', new Set(['rust'])).mode,
    'plugin-installed'
  )
})
