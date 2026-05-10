import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { AppError } from '../../../../shared/error'
import { WorkspaceEditHelper } from '../../../../main/storage/workspace/utils/WorkspaceEditHelper'

test('WorkspaceEditHelper parses and applies Codex-style update hunks', () => {
  const helper = new WorkspaceEditHelper()
  const files = helper.parsePatchDocument(`*** Begin Patch
*** Update File: src/example.ts
@@
 export function greet(name: string): string {
-  return 'hello ' + name
+  return \`hello \${name}\`
 }
*** End Patch
`)

  assert.equal(files.length, 1)
  assert.equal(files[0]?.path, 'src/example.ts')

  const result = helper.applyPatchDocumentHunks(
    "export function greet(name: string): string {\n  return 'hello ' + name\n}\n",
    files[0]!.hunks
  )

  assert.equal(
    result.content,
    'export function greet(name: string): string {\n  return `hello ${name}`\n}\n'
  )
  assert.equal(result.operations, 1)
  assert.equal(result.replacements, 1)
})

test('WorkspaceEditHelper parses add, delete, and move file operations', () => {
  const helper = new WorkspaceEditHelper()
  const files = helper.parsePatchDocument(`*** Begin Patch
*** Add File: src/new.ts
+export const value = 1
*** Delete File: src/old.ts
*** Update File: src/from.ts
*** Move to: src/to.ts
*** End Patch
`)

  assert.deepEqual(
    files.map((file) => ({ kind: file.kind, path: file.path, moveTo: file.moveTo })),
    [
      { kind: 'add', path: 'src/new.ts', moveTo: undefined },
      { kind: 'delete', path: 'src/old.ts', moveTo: undefined },
      { kind: 'update', path: 'src/from.ts', moveTo: 'src/to.ts' },
    ]
  )
  assert.equal(files[0]?.content, 'export const value = 1\n')
})

test('WorkspaceEditHelper reports ambiguous update hunks with candidates', () => {
  const helper = new WorkspaceEditHelper()
  const files = helper.parsePatchDocument(`*** Begin Patch
*** Update File: src/example.ts
@@
-const flag = true
+const flag = false
*** End Patch
`)

  assert.throws(
    () => helper.applyPatchDocumentHunks('const flag = true\nconst flag = true\n', files[0]!.hunks),
    (error: unknown) =>
      error instanceof AppError &&
      error.code === 'VALIDATION' &&
      Array.isArray(error.context.candidates)
  )
})
