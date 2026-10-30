import { expect, test } from 'bun:test'

import {
  isCodeViewerFileDirty,
  mergeCodeViewerFile,
} from '@/features/codeViewer/codeViewerFileState'
import type { CodeViewerFileTab } from '@/features/codeViewer/codeViewerTypes'

const clean: CodeViewerFileTab = {
  kind: 'file',
  id: 'f',
  path: 'main.ts',
  label: 'main.ts',
  content: 'before',
  diskContent: 'before',
  revision: 'a',
  truncated: false,
}
const incoming = { ...clean, content: 'external', diskContent: 'external', revision: 'b' }

test('clean tabs follow disk while dirty drafts retain their content and report the external version', () => {
  expect(mergeCodeViewerFile(clean, incoming).content).toBe('external')
  const dirty = { ...clean, content: 'my draft' }
  const merged = mergeCodeViewerFile(dirty, incoming)
  expect(merged.content).toBe('my draft')
  expect(merged.revision).toBe('a')
  expect(merged.externalRevision).toBe('b')
  expect(merged.externalContent).toBe('external')
  expect(isCodeViewerFileDirty(merged)).toBe(true)
  expect(isCodeViewerFileDirty({ ...dirty, content: 'before' })).toBe(false)
  expect(mergeCodeViewerFile(dirty, clean)).toBe(dirty)
})
