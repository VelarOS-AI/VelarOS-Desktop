import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'

import { createAgentTools, createMcpLikeServer, createWorkspace } from '../dist/index.js'

async function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'velaros-workspace-'))
}

test('read/search/resolve/prepare/apply/validate/rollback text transaction', async () => {
  const root = await tmp()
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(
    path.join(root, 'src/a.ts'),
    'export const x = 1\nfunction hello() {\n  return x\n}\n'
  )
  const workspace = await createWorkspace({ root })

  const read = await workspace.read({ path: 'src/a.ts' })
  assert.equal(read.content.includes('export const x = 1'), true)

  const search = await workspace.search({ query: 'hello' })
  assert.equal(search.hits.length > 0, true)

  const resolved = await workspace.resolveTarget({
    path: 'src/a.ts',
    target: { exactSnippet: 'export const x = 1' },
    expectedMatches: 1,
  })
  assert.equal(resolved.status, 'resolved')
  if (resolved.status !== 'resolved') return

  const tx = await workspace.prepareEdit({
    operations: [
      {
        targetId: resolved.target.targetId,
        operation: {
          type: 'replace_text',
          oldText: 'export const x = 1',
          newText: 'export const x = 2',
        },
      },
    ],
  })
  assert.equal(tx.status, 'prepared')
  assert.match(tx.diff, /export const x = 2/)

  const applied = await workspace.applyEdit({ transactionId: tx.transactionId })
  assert.equal(applied.status, 'applied')
  assert.match(await fs.readFile(path.join(root, 'src/a.ts'), 'utf8'), /x = 2/)

  const validation = await workspace.validate({
    transactionId: tx.transactionId,
    postconditions: [{ type: 'must_contain', value: 'x = 2' }],
  })
  assert.equal(validation.ok, true)

  await workspace.rollback({ transactionId: tx.transactionId })
  assert.match(await fs.readFile(path.join(root, 'src/a.ts'), 'utf8'), /x = 1/)
})

test('workspace.stat reports text file metadata without body content', async () => {
  const root = await tmp()
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'src/a.ts'), 'export const a = 1;\nexport const b = 2;\n')
  const workspace = await createWorkspace({ root })

  const stat = await workspace.stat({ path: 'src/a.ts' })

  assert.equal(stat.path, 'src/a.ts')
  assert.equal(stat.exists, true)
  assert.equal(stat.kind, 'file')
  assert.equal(stat.isBinary, false)
  assert.equal(stat.readableText, true)
  assert.equal(stat.lineCount, 2)
  assert.ok(stat.sizeBytes > 0)
  assert.ok(stat.revision)
  assert.deepEqual(stat.recommendedRead, {
    path: 'src/a.ts',
    range: { startLine: 1, endLine: 2 },
  })
  assert.equal(Object.hasOwn(stat, 'content'), false)
})

test('workspace.stat returns stable metadata for directory, missing, and binary targets', async () => {
  const root = await tmp()
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'src/blob.bin'), Buffer.from([0, 1, 2, 3, 255]))
  const workspace = await createWorkspace({ root })

  const directory = await workspace.stat({ path: 'src' })
  assert.equal(directory.exists, true)
  assert.equal(directory.kind, 'directory')
  assert.equal(directory.readableText, false)
  assert.equal(directory.recommendedRead, null)

  const missing = await workspace.stat({ path: 'src/missing.ts' })
  assert.equal(missing.exists, false)
  assert.equal(missing.kind, 'missing')
  assert.equal(missing.revision, null)
  assert.equal(missing.recommendedRead, null)

  const binary = await workspace.stat({ path: 'src/blob.bin' })
  assert.equal(binary.exists, true)
  assert.equal(binary.kind, 'file')
  assert.equal(binary.isBinary, true)
  assert.equal(binary.readableText, false)
  assert.equal(binary.lineCount, null)
  assert.equal(binary.recommendedRead, null)
})

test('MCP workspace server treats omitted args as an empty object for no-arg tools', async () => {
  const root = await tmp()
  const workspace = await createWorkspace({ root })
  const server = createMcpLikeServer(workspace)

  const status = await server.callTool('velaros_workspace_status')

  assert.equal(status.root, root)
  assert.ok(Array.isArray(status.plugins))
})

test('workspace agent tool descriptions include the progressive evidence protocol', async () => {
  const root = await tmp()
  const workspace = await createWorkspace({ root })
  const tools = new Map(createAgentTools(workspace).map((tool) => [tool.name, tool]))
  const names = [
    'velaros_workspace_list_files',
    'velaros_workspace_search',
    'velaros_workspace_file_stat',
    'velaros_workspace_read',
    'velaros_workspace_resolve_target',
    'velaros_workspace_build_evidence',
  ]

  for (const name of names) {
    const description = tools.get(name)?.description ?? ''
    assert.match(description, /描述：/)
    assert.match(description, /适合：/)
    assert.match(description, /禁止：/)
    assert.match(description, /强制流程：/)
    assert.match(description, /用法：/)
    assert.match(description, /示例：/)
    assert.match(
      description,
      /list_files\/search -> file_stat\/read\(bounded\) -> resolve_target -> build_evidence/
    )
    assert.match(description, /EvidencePack/)
    assert.match(description, /citation/)
    assert.match(description, /revision/)
  }
})

test('buildEvidencePack resolves targetId into citable current window', async () => {
  const root = await tmp()
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(
    path.join(root, 'src/a.ts'),
    ['line 1', 'line 2', 'target line', 'line 4', 'line 5'].join('\n')
  )
  const workspace = await createWorkspace({ root })

  const resolved = await workspace.resolveTarget({
    path: 'src/a.ts',
    target: { exactSnippet: 'target line' },
    expectedMatches: 1,
  })
  assert.equal(resolved.status, 'resolved')
  if (resolved.status !== 'resolved') return

  const pack = await workspace.buildEvidencePack({
    target: { targetId: resolved.target.targetId },
    include: { currentWindow: true, windowLinesBefore: 1, windowLinesAfter: 1 },
  })

  assert.equal(pack.target?.targetId, resolved.target.targetId)
  assert.equal(pack.freshContext?.path, 'src/a.ts')
  assert.equal(pack.freshContext?.revision, resolved.target.baseRevision)
  assert.deepEqual(pack.freshContext?.targetRange, {
    startLine: 3,
    endLine: 3,
    startOffset: 14,
    endOffset: 25,
    startColumn: 1,
    endColumn: 12,
  })
  assert.deepEqual(pack.freshContext?.contextRange, { startLine: 2, endLine: 4 })
  assert.deepEqual(pack.freshContext?.citation, {
    path: 'src/a.ts',
    revision: resolved.target.baseRevision,
    range: {
      startLine: 3,
      endLine: 3,
      startOffset: 14,
      endOffset: 25,
      startColumn: 1,
      endColumn: 12,
    },
  })
  assert.match(pack.freshContext?.currentWindow ?? '', /line 2\ntarget line\nline 4/)
  assert.equal(pack.freshContext?.hasMoreBefore, true)
  assert.equal(pack.freshContext?.hasMoreAfter, true)
  assert.ok(pack.freshContext?.suggestedReads?.length >= 1)
})

test('buildEvidencePack can build citable context from path and range', async () => {
  const root = await tmp()
  await fs.writeFile(path.join(root, 'notes.txt'), 'alpha\nbeta\ngamma\n')
  const workspace = await createWorkspace({ root })

  const pack = await workspace.buildEvidencePack({
    target: { path: 'notes.txt', range: { startLine: 2, endLine: 2 } },
    include: { currentWindow: true, windowLinesBefore: 1, windowLinesAfter: 1 },
  })

  assert.equal(pack.target, undefined)
  assert.equal(pack.freshContext?.path, 'notes.txt')
  assert.deepEqual(pack.freshContext?.targetRange, { startLine: 2, endLine: 2 })
  assert.deepEqual(pack.freshContext?.contextRange, { startLine: 1, endLine: 3 })
  assert.equal(pack.freshContext?.citation?.path, 'notes.txt')
  assert.match(pack.freshContext?.currentWindow ?? '', /alpha\nbeta\ngamma/)
})

test('search falls back when ripgrep command is missing and reports requirement', async () => {
  const root = await tmp()
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'src/a.ts'), 'export const needle = "found"\n')
  const workspace = await createWorkspace({
    root,
    providers: {
      command: {
        async run(input) {
          return {
            exitCode: 127,
            stdout: '',
            stderr: 'zsh: command not found: rg',
            toolRequirements: [
              {
                kind: 'missing-command',
                command: input.command,
                reason: `${input.command} is not available on PATH.`,
                sourceCommand: input.command,
              },
            ],
          }
        },
      },
    },
  })

  const search = await workspace.search({ query: 'needle' })

  assert.equal(search.backend, 'adapters')
  assert.equal(search.hits.length, 1)
  assert.equal(search.hits[0].path, 'src/a.ts')
  assert.equal(search.toolRequirements?.[0]?.kind, 'missing-command')
  assert.equal(search.toolRequirements?.[0]?.command, 'rg')
})

test('json patch strategy updates structured data', async () => {
  const root = await tmp()
  await fs.writeFile(path.join(root, 'package.json'), '{"name":"demo","version":"0.0.1"}\n')
  const workspace = await createWorkspace({ root })
  const target = await workspace.resolveTarget({
    path: 'package.json',
    target: { lineHint: { startLine: 1, endLine: 1 } },
  })
  assert.equal(target.status, 'resolved')
  const tx = await workspace.prepareEdit({
    operations: [
      {
        targetId: target.status === 'resolved' ? target.target.targetId : undefined,
        operation: {
          type: 'json_patch',
          patches: [{ op: 'replace', path: '/version', value: '0.0.2' }],
        },
      },
    ],
  })
  await workspace.applyEdit({ transactionId: tx.transactionId })
  const parsed = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
  assert.equal(parsed.version, '0.0.2')
})

test('prepareEdit text patch without resolvable path yields NOT_SUPPORTED snapshot error', async () => {
  const root = await tmp()
  await fs.writeFile(path.join(root, 'solo.txt'), 'hello')
  const workspace = await createWorkspace({ root })

  await assert.rejects(
    () =>
      workspace.prepareEdit({
        operations: [{ operation: { type: 'replace_text', oldText: 'hello', newText: 'HELLO' } }],
      }),
    (err) =>
      err.reason === 'NOT_SUPPORTED' &&
      typeof err.message === 'string' &&
      err.message.includes('loaded text snapshot')
  )
})

test('prepareEdit rejects stale input.baseRevision without resolveTarget', async () => {
  const root = await tmp()
  await fs.writeFile(path.join(root, 'data.txt'), 'line one\n')
  const workspace = await createWorkspace({ root })

  const read1 = await workspace.read({ path: 'data.txt' })
  const rev1 = read1.snapshot.revision

  await fs.writeFile(path.join(root, 'data.txt'), 'line one\nline two\n')

  await assert.rejects(
    () =>
      workspace.prepareEdit({
        operations: [
          {
            operation: {
              type: 'replace_text',
              path: 'data.txt',
              oldText: 'line one',
              newText: 'line ONE',
            },
          },
        ],
        baseRevision: rev1,
      }),
    (err) => err.reason === 'BASE_REVISION_MISMATCH'
  )

  const read2 = await workspace.read({ path: 'data.txt' })
  const tx = await workspace.prepareEdit({
    operations: [
      {
        operation: {
          type: 'replace_text',
          path: 'data.txt',
          oldText: 'line one',
          newText: 'line ONE',
        },
      },
    ],
    baseRevision: read2.snapshot.revision,
  })
  assert.equal(tx.status, 'prepared')
  const applied = await workspace.applyEdit({ transactionId: tx.transactionId })
  assert.equal(applied.status, 'applied')
})

test('applyEdit queues same-file writers and reports stale follower revision', async () => {
  const root = await tmp()
  await fs.writeFile(path.join(root, 'shared.txt'), 'one\n')
  const workspace = await createWorkspace({ root })

  const firstTx = await workspace.prepareEdit({
    operations: [
      {
        operation: {
          type: 'replace_text',
          path: 'shared.txt',
          oldText: 'one',
          newText: 'two',
        },
      },
    ],
  })
  const secondTx = await workspace.prepareEdit({
    operations: [
      {
        operation: {
          type: 'replace_text',
          path: 'shared.txt',
          oldText: 'one',
          newText: 'three',
        },
      },
    ],
  })

  let releaseWrite
  let enteredWrite
  const firstWriteEntered = new Promise((resolve) => {
    enteredWrite = resolve
  })
  const releaseFirstWrite = new Promise((resolve) => {
    releaseWrite = resolve
  })
  const originalWrite = workspace.store.write.bind(workspace.store)
  let delayedFirstWrite = false
  workspace.store.write = async (...args) => {
    if (!delayedFirstWrite && args[0] === 'shared.txt') {
      delayedFirstWrite = true
      enteredWrite()
      await releaseFirstWrite
    }
    return originalWrite(...args)
  }

  const firstApply = workspace.applyEdit({ transactionId: firstTx.transactionId })
  await firstWriteEntered

  let secondSettled = false
  const secondApply = workspace.applyEdit({ transactionId: secondTx.transactionId }).finally(() => {
    secondSettled = true
  })

  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(secondSettled, false)

  releaseWrite()
  const firstResult = await firstApply
  assert.equal(firstResult.status, 'applied')

  await assert.rejects(
    secondApply,
    (err) =>
      err.reason === 'BASE_REVISION_MISMATCH' &&
      err.suggestedNextAction ===
        'Re-read the affected file and retry with the latest snapshot.revision.'
  )
  assert.equal(await fs.readFile(path.join(root, 'shared.txt'), 'utf8'), 'two\n')
})

test('applyEdit safely rebases queued non-overlapping text edits', async () => {
  const root = await tmp()
  await fs.writeFile(path.join(root, 'shared.txt'), 'alpha\nbeta\n')
  const workspace = await createWorkspace({ root })

  const firstTx = await workspace.prepareEdit({
    operations: [
      {
        operation: {
          type: 'replace_text',
          path: 'shared.txt',
          oldText: 'alpha',
          newText: 'ALPHA',
        },
      },
    ],
  })
  const secondTx = await workspace.prepareEdit({
    operations: [
      {
        operation: {
          type: 'replace_text',
          path: 'shared.txt',
          oldText: 'beta',
          newText: 'BETA',
        },
      },
    ],
  })

  let releaseWrite
  let enteredWrite
  const firstWriteEntered = new Promise((resolve) => {
    enteredWrite = resolve
  })
  const releaseFirstWrite = new Promise((resolve) => {
    releaseWrite = resolve
  })
  const originalWrite = workspace.store.write.bind(workspace.store)
  let delayedFirstWrite = false
  workspace.store.write = async (...args) => {
    if (!delayedFirstWrite && args[0] === 'shared.txt') {
      delayedFirstWrite = true
      enteredWrite()
      await releaseFirstWrite
    }
    return originalWrite(...args)
  }

  const firstApply = workspace.applyEdit({ transactionId: firstTx.transactionId })
  await firstWriteEntered

  const secondApply = workspace.applyEdit({ transactionId: secondTx.transactionId })
  releaseWrite()

  await firstApply
  const secondResult = await secondApply

  assert.deepEqual(secondResult.rebasedFiles, ['shared.txt'])
  assert.equal(await fs.readFile(path.join(root, 'shared.txt'), 'utf8'), 'ALPHA\nBETA\n')
})

test('append_text and insert_text_at_anchor remain queue friendly after external edits', async () => {
  const root = await tmp()
  await fs.writeFile(path.join(root, 'notes.txt'), 'middle\n')
  const workspace = await createWorkspace({ root })

  const appendTx = await workspace.prepareEdit({
    operations: [
      {
        operation: {
          type: 'append_text',
          path: 'notes.txt',
          text: 'tail\n',
        },
      },
    ],
  })
  await fs.writeFile(path.join(root, 'notes.txt'), 'head\nmiddle\n')
  const appendResult = await workspace.applyEdit({ transactionId: appendTx.transactionId })
  assert.deepEqual(appendResult.rebasedFiles, ['notes.txt'])
  assert.equal(await fs.readFile(path.join(root, 'notes.txt'), 'utf8'), 'head\nmiddle\ntail\n')

  const anchorTx = await workspace.prepareEdit({
    operations: [
      {
        operation: {
          type: 'insert_text_at_anchor',
          path: 'notes.txt',
          anchorText: 'middle\n',
          position: 'after',
          text: 'after-middle\n',
        },
      },
    ],
  })
  await fs.writeFile(path.join(root, 'notes.txt'), 'head\nprefix\nmiddle\ntail\n')
  const anchorResult = await workspace.applyEdit({ transactionId: anchorTx.transactionId })
  assert.deepEqual(anchorResult.rebasedFiles, ['notes.txt'])
  assert.equal(
    await fs.readFile(path.join(root, 'notes.txt'), 'utf8'),
    'head\nprefix\nmiddle\nafter-middle\ntail\n'
  )
})

test('batch scheduler supports dependencies and concurrency', async () => {
  const root = await tmp()
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'src/a.txt'), 'alpha beta')
  await fs.writeFile(path.join(root, 'src/b.txt'), 'beta gamma')
  const workspace = await createWorkspace({ root })
  const batch = await workspace.runBatch({
    concurrency: 2,
    tasks: [
      { id: 'read-a', op: { kind: 'read', input: { path: 'src/a.txt' } } },
      {
        id: 'search-beta',
        dependsOn: ['read-a'],
        op: { kind: 'search', input: { query: 'beta' } },
      },
    ],
  })
  assert.equal(batch.ok, true)
  assert.equal(batch.results.length, 2)
})
