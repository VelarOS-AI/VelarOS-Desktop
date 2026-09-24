import { Database } from 'bun:sqlite'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CommandExecutionDetailsMigration } from '@main/platform/infrastructure/storage/Migration005CommandExecutionDetails'

test('execution metadata survives migration replay and follows command history deletion', () => {
  const database = new Database(':memory:')
  try {
    database.exec('PRAGMA foreign_keys=ON; CREATE TABLE command_runs(id TEXT PRIMARY KEY);')
    database.exec(CommandExecutionDetailsMigration.upSql!)
    database.exec("INSERT INTO command_runs VALUES ('run-1')")
    const metadata = JSON.stringify({
      capture: { status: 'failed', error: 'disk full' },
      cleanupIncomplete: true,
    })
    database.prepare('INSERT INTO command_execution_details VALUES (?, ?)').run('run-1', metadata)
    database.exec(CommandExecutionDetailsMigration.upSql!)
    assert.deepEqual(
      database.prepare('SELECT metadata_json FROM command_execution_details').get(),
      { metadata_json: metadata }
    )
    database.exec("DELETE FROM command_runs WHERE id='run-1'")
    assert.deepEqual(database.prepare('SELECT * FROM command_execution_details').all(), [])
  } finally {
    database.close()
  }
})
