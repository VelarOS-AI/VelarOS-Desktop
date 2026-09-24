import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { Database } from 'bun:sqlite'

import {
  DesktopKernelStateBackend,
  type DesktopKernelStateDatabaseFactory,
} from '../../../../../src/main/platform/infrastructure/storage/DesktopKernelStateBackend'

const roots: string[] = []

const createBunSqliteDatabase: DesktopKernelStateDatabaseFactory = (databasePath) => {
  const database = new Database(databasePath, { create: true })
  // Desktop's TS projects intentionally model Node/Electron, while this maintained test runs in Bun.
  const bunDatabase = database as unknown as {
    query(sql: string): {
      get(...parameters: readonly unknown[]): unknown
      all(...parameters: readonly unknown[]): readonly unknown[]
      run(...parameters: readonly unknown[]): { readonly changes: number | bigint }
    }
    run(sql: string): unknown
    close(): void
  }
  return {
    prepare: (sql) => {
      const statement = bunDatabase.query(sql)
      return {
        get: (...parameters) => statement.get(...parameters),
        all: (...parameters) => statement.all(...parameters),
        run: (...parameters) => statement.run(...parameters),
      }
    },
    pragma: (source) => bunDatabase.run(`PRAGMA ${source}`),
    exec: (sql) => bunDatabase.run(sql),
    close: () => bunDatabase.close(),
  }
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function createBackendRoot(): Promise<{
  root: string
  resolvePath: (namespace: string) => string
}> {
  const root = await mkdtemp(join(tmpdir(), 'velaros-kernel-state-'))
  roots.push(root)
  return {
    root,
    resolvePath: (namespace) => join(root, namespace, 'state.sqlite'),
  }
}

void describe('Desktop Kernel state backend', () => {
  void test('keeps namespaces physically separate and durable across backend instances', async () => {
    const { root, resolvePath } = await createBackendRoot()
    await mkdir(join(root, 'module-a'), { recursive: true })
    await mkdir(join(root, 'module-b'), { recursive: true })

    const first = new DesktopKernelStateBackend(resolvePath, createBunSqliteDatabase)
    await first.set('module-a', 'project/active', { title: 'A' })
    await first.set('module-b', 'project/active', { title: 'B' })
    assert.deepEqual(await first.list('module-a'), ['project/active'])
    assert.deepEqual(await first.get('module-a', 'project/active'), { title: 'A' })
    first.close()

    assert.ok((await readdir(join(root, 'module-a'))).includes('state.sqlite'))
    assert.ok((await readdir(join(root, 'module-b'))).includes('state.sqlite'))

    const reopened = new DesktopKernelStateBackend(resolvePath, createBunSqliteDatabase)
    assert.deepEqual(await reopened.get('module-a', 'project/active'), { title: 'A' })
    assert.deepEqual(await reopened.get('module-b', 'project/active'), { title: 'B' })
    assert.equal(await reopened.get('module-a', 'missing'), undefined)
    reopened.close()
  })

  void test('rejects non-JSON and unbounded keys at the host boundary', async () => {
    const { root, resolvePath } = await createBackendRoot()
    await mkdir(join(root, 'module-a'), { recursive: true })
    const backend = new DesktopKernelStateBackend(resolvePath, createBunSqliteDatabase)
    await assert.rejects(backend.set('module-a', 'value', BigInt(1)), /JSON/u)
    await assert.rejects(backend.set('module-a', 'x'.repeat(513), true), /512/u)
    backend.close()
  })
})
