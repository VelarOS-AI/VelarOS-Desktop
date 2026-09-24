import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDatabaseManager } from '../../../../../src/main/platform/infrastructure/storage/DatabaseManager'

type Database = ReturnType<ReturnType<typeof createDatabaseManager>['getInstance']>

void test('database ownership is lazy and permanent shutdown does not reopen a connection', () => {
  let opens = 0
  let initializes = 0
  let closes = 0
  const database = {
    name: 'test',
    close: () => {
      closes++
    },
  } as unknown as Database
  const manager = createDatabaseManager({
    open: () => {
      opens++
      return database
    },
    initialize: () => {
      initializes++
    },
  })
  assert.equal(opens, 0)
  assert.equal(manager.getInstance(), database)
  assert.equal(manager.getInstance(), database)
  assert.equal(opens, 1)
  assert.equal(initializes, 1)
  manager.close()
  manager.close()
  assert.equal(closes, 1)
  assert.throws(() => manager.getInstance(), /closed/)
})

void test('initialization and close failures retain ownership until cleanup succeeds', () => {
  let opens = 0
  let closes = 0
  const manager = createDatabaseManager({
    open: () => {
      opens++
      return {
        name: 'test',
        close: () => {
          if (++closes === 1) throw new Error('close failed')
        },
      } as unknown as Database
    },
    initialize: () => {
      if (opens === 1) throw new Error('migration failed')
    },
  })
  assert.throws(() => manager.getInstance(), AggregateError)
  assert.equal(opens, 1)
  manager.getInstance()
  assert.equal(opens, 2)
  assert.equal(closes, 2)
  manager.close()
  assert.equal(closes, 3)
})

void test('closing failure blocks new requests while the same connection remains retryable', () => {
  let closes = 0
  const manager = createDatabaseManager({
    open: () =>
      ({
        name: 'test',
        close: () => {
          if (++closes === 1) throw new Error('close failed')
        },
      }) as unknown as Database,
    initialize: () => {},
  })
  manager.getInstance()
  assert.throws(() => manager.close(), /close failed/)
  assert.throws(() => manager.getInstance(), /closed/)
  manager.close()
  assert.equal(closes, 2)
})

void test('initialization cannot create a second connection through reentrant access', () => {
  let opens = 0
  let closes = 0
  const manager = createDatabaseManager({
    open: () => {
      opens++
      return {
        name: 'test',
        close: () => {
          closes++
        },
      } as unknown as Database
    },
    initialize: () => {
      manager.getInstance()
    },
  })
  assert.throws(() => manager.getInstance(), /cannot reenter/)
  assert.equal(opens, 1)
  assert.equal(closes, 1)
  manager.close()
})
