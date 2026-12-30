import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { UpdatePreferencesStore } from '../../../../src/main/infrastructure/storage/UpdatePreferencesStore'

void test('defaults to the installer channel and persists a user-selected channel', () => {
  const dir = mkdtempSync(join(tmpdir(), 'velaros-update-prefs-'))
  try {
    const path = join(dir, 'update-preferences.json')
    const store = new UpdatePreferencesStore(path, 'stable')
    assert.equal(store.channel, 'stable')

    store.setChannel('canary')
    assert.equal(store.channel, 'canary')
    assert.equal(new UpdatePreferencesStore(path, 'stable').channel, 'canary')

    store.setChannel('stable')
    assert.equal(new UpdatePreferencesStore(path, 'canary').channel, 'stable')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

void test('falls back to the installer channel when the preference file is invalid', () => {
  const dir = mkdtempSync(join(tmpdir(), 'velaros-update-prefs-'))
  try {
    const path = join(dir, 'update-preferences.json')
    writeFileSync(path, JSON.stringify({ version: 2, channel: 'beta' }), 'utf8')
    assert.equal(new UpdatePreferencesStore(path, 'canary').channel, 'canary')

    writeFileSync(path, 'not json', 'utf8')
    assert.equal(new UpdatePreferencesStore(path, 'stable').channel, 'stable')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
