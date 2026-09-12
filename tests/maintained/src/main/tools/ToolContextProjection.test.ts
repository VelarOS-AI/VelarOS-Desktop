import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { projectTools } from '@velaros-ai/project/agent'
import { systemTools } from '@velaros-ai/system'
import { z } from 'zod'

import { projectToolContext } from '../../../../../src/main/tools/ToolContextProjection'
import type { ToolContext } from '../../../../../src/main/tools/ToolContextTypes'
import { ToolRegistry } from '../../../../../src/main/tools/ToolRegistry'

function context(ports: Record<string, unknown>): ToolContext {
  return { abortSignal: new AbortController().signal, ...ports } as ToolContext
}

void test('ToolRegistry applies the same boundary to execution and availability hooks', async () => {
  const registry = new ToolRegistry()
  const base = context({ computer: { screenshot: () => 'image', typeText: () => 'input' } })
  registry.register(
    'fixture:capture',
    {
      name: 'fixture:capture',
      category: 'computer-control',
      role: 'inspect',
      description: 'fixture',
      schema: z.object({}),
      permissions: ['screen:capture'],
      isAvailable: (ctx) => {
        void ctx.computer.typeText
        return true
      },
      execute: async (_args, ctx) => ctx.computer.typeText('unexpected input'),
    },
    'computer-control'
  )
  const registered = registry.get('fixture:capture')!
  assert.equal(registered.isAvailable?.(base), false)
  await assert.rejects(async () => registered.execute({}, base), /未声明的能力/)
})

void test('read declarations keep their narrow host ports even in built-in categories', async () => {
  const kernel = { read: async () => 'read', applyEdit: () => 'write', rollback: () => 'write' }
  const base = context({
    project: {
      getRootPath: () => '/fixture',
      kernel: async () => kernel,
      runCommand: () => 'shell',
      prepareMutation: () => 'write',
    },
    system: { globalSearch: () => 'search', runCommand: () => 'shell' },
    office: {
      hasProjectRoot: () => true,
      project: {
        getRootPath: () => '/fixture',
        prepareMutation: () => 'write',
        kernel: async () => kernel,
      },
      system: { runCommand: () => 'shell' },
    },
    computer: { ensureAvailable: () => true, screenshot: () => 'image', typeText: () => 'input' },
    memory: {
      recall: () => 'memory',
      captureEvidence: () => 'write',
      archiveMemory: () => 'write',
    },
    knowledge: {
      searchKnowledge: () => 'search',
      reindexKnowledge: () => 'write',
      ensureWorkspaceSynced: (_root: string, options?: unknown) => options ?? 'cached-sync',
    },
  })
  for (const categoryId of ['fixture', 'system-files', 'project-files', 'office']) {
    const read = projectToolContext(base, {
      toolName: 'fixture:read',
      categoryId,
      permissions: ['fs:read'],
    })
    assert.equal(read.system.globalSearch({} as never), 'search')
    assert.throws(() => read.system.runCommand, /未声明的能力/)
    assert.throws(() => read.project.runCommand, /未声明的能力/)
    assert.throws(() => read.project.prepareMutation, /未声明的能力/)
    assert.equal(await (await read.project.kernel()).read({ path: 'README.md' }), 'read')
    assert.throws(
      () => (read.office.project as unknown as Record<string, unknown>).prepareMutation,
      /未声明的能力/
    )
    assert.throws(
      () => (read.office.project as unknown as Record<string, unknown>).kernel,
      /未声明的能力/
    )
    assert.throws(() => read.office.system, /未声明的能力/)
  }
  const readKernel = await projectToolContext(base, {
    toolName: 'fixture:read',
    categoryId: 'project-files',
    permissions: ['fs:read'],
  }).project.kernel()
  assert.throws(() => readKernel.applyEdit, /未声明的能力/)
  const capture = projectToolContext(base, {
    toolName: 'fixture:capture',
    categoryId: 'computer-control',
    permissions: ['screen:capture'],
  })
  assert.equal(capture.computer.screenshot(), 'image')
  assert.throws(() => capture.computer.typeText, /未声明的能力/)
  const memory = projectToolContext(base, {
    toolName: 'fixture:recall',
    categoryId: 'memory',
    permissions: ['memory:read'],
  })
  assert.equal(memory.memory.recall('query'), 'memory')
  assert.throws(() => memory.memory.captureEvidence, /未声明的能力/)
  assert.throws(() => memory.memory.archiveMemory, /未声明的能力/)
  assert.throws(() => memory.knowledge.reindexKnowledge, /未声明的能力/)
  assert.equal(memory.knowledge.ensureWorkspaceSynced('/fixture'), 'cached-sync')
  assert.throws(
    () => memory.knowledge.ensureWorkspaceSynced('/fixture', { force: true }),
    /未声明的能力/
  )
})

void test('reflection cannot recover revoked context ports and write declarations still work', async () => {
  const host = context({
    computer: { typeText: () => 'typed' },
    system: { runCommand: () => 'executed' },
  })
  const base = Object.create(host) as ToolContext
  const projected = projectToolContext(base, {
    toolName: 'fixture:read',
    categoryId: 'fixture',
    permissions: ['screen:capture'],
  })
  assert.equal(Object.getPrototypeOf(projected), null)
  assert.equal(Reflect.get(projected, '__proto__'), null)
  assert.equal(Object.getOwnPropertyDescriptor(projected, '__proto__')?.value, null)
  for (const probe of ['toJSON', 'constructor', 'valueOf', 'then']) {
    assert.equal(Reflect.get(projected, probe), undefined)
  }
  const computer = Object.getOwnPropertyDescriptor(projected, 'computer')?.value
  assert.equal(Object.getOwnPropertyDescriptor(computer, 'typeText'), undefined)
  assert.equal(Object.getPrototypeOf(computer), null)
  assert.throws(() => computer.typeText, /未声明的能力/)
  const input = projectToolContext(base, {
    toolName: 'fixture:input',
    categoryId: 'computer-control',
    permissions: ['input:control'],
  })
  assert.equal(input.computer.typeText('text'), 'typed')
  const execution = projectToolContext(base, {
    toolName: 'fixture:run',
    categoryId: 'system-execution',
    permissions: ['process:exec'],
  })
  assert.equal(execution.system.runCommand('command'), 'executed')
})

void test('actual system read/grep and project read retain their required narrow ports', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-tool-read-'))
  try {
    const path = join(root, 'fixture.txt')
    await writeFile(path, 'needle\nother\n')
    let searches = 0
    const base = context({
      system: {
        globalSearch: async () => {
          searches += 1
          return { matches: [{ path, line: 1, column: 1, excerpt: 'needle' }], truncated: false }
        },
      },
      project: {
        getRootPath: () => root,
        kernel: async () => ({
          read: async () => ({
            snapshot: { path: 'fixture.txt', exists: true, isDirectory: false, isBinary: false },
            content: 'needle\n',
            totalLines: 1,
            hasMore: false,
          }),
        }),
      },
    })
    const readTool = systemTools['system:read']
    const readResult = await readTool.execute(
      { path, startLine: 1, endLine: 2 },
      projectToolContext(base, {
        toolName: 'system:read',
        categoryId: 'system-files',
        permissions: readTool.permissions ?? [],
      })
    )
    assert.match(JSON.stringify(readResult), /needle/)
    const searchTool = systemTools['system:search']
    const searchResult = await searchTool.execute(
      { path: root, pattern: 'needle', limit: 10 },
      projectToolContext(base, {
        toolName: 'system:search',
        categoryId: 'system-files',
        permissions: searchTool.permissions ?? [],
      })
    )
    assert.ok(searchResult && typeof searchResult === 'object' && 'count' in searchResult)
    assert.equal(searchResult.count, 1)
    assert.match(JSON.stringify(searchResult), /needle/)
    assert.equal(searches, 1)
    const tool = projectTools['project:read']!
    const projected = projectToolContext(base, {
      toolName: 'project:read',
      categoryId: 'project-files',
      permissions: tool.permissions ?? [],
    })
    const result = await tool.execute({ path: 'fixture.txt', maxChars: 100 }, projected)
    assert.match(JSON.stringify(result), /needle/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
