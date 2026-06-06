/**
 * @test-meta
 * title: AirJelly Gateway session store
 * summary: 主进程 · 模型：验证 AirJelly Gateway 会话归一化的核心行为与回归场景。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { AirJellyGatewaySessionStore } from '../../../../packages/model-runtime/src/AirJellyGatewaySessionStore'
import type { AirJellyGatewayRuntimeConfig } from '../../../../packages/model-runtime/src/AirJellyGatewaySigner'

test('AirJellyGatewaySessionStore falls back to a finite expiry for malformed expires_in', () => {
  const store = new AirJellyGatewaySessionStore()
  const before = Math.floor(Date.now() / 1000)

  const session = store.normalizeAuthResponse(
    {
      access_token: 'Bearer next-access',
      refresh_token: 'next-refresh',
      expires_in: 'not-a-number',
    },
    'previous-refresh'
  )

  assert.equal(session.access_token, 'next-access')
  assert.equal(session.refresh_token, 'next-refresh')
  assert.equal(Number.isFinite(session.expires_at), true)
  assert.ok(session.expires_at >= before + 3_500)
  assert.ok(session.expires_at <= before + 3_700)
})

test('AirJellyGatewaySessionStore normalizes malformed cached expiry to expired', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-airjelly-session-store-'))
  const sessionCachePath = join(directory, 'airjelly-session.json')
  const externalAuthPath = join(directory, 'external-auth.json')
  const store = new AirJellyGatewaySessionStore()

  await writeFile(
    sessionCachePath,
    JSON.stringify({
      access_token: 'cached-access',
      refresh_token: 'cached-refresh',
      expires_at: 'not-a-number',
    })
  )

  try {
    const sessions = store.getSessionCandidates(
      createRuntimeConfig(sessionCachePath, externalAuthPath)
    )

    assert.equal(sessions.length, 1)
    assert.deepEqual(sessions[0], {
      access_token: 'cached-access',
      refresh_token: 'cached-refresh',
      expires_at: 1,
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('AirJellyGatewaySessionStore returns refreshed session when cache persistence fails', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-airjelly-session-store-'))
  const sessionCachePath = join(directory, 'airjelly-session-directory')
  const externalAuthPath = join(directory, 'external-auth.json')
  const store = new AirJellyGatewaySessionStore()

  await mkdir(sessionCachePath)

  try {
    const session = store.rememberSession(
      createRuntimeConfig(sessionCachePath, externalAuthPath),
      {
        access_token: 'next-access',
        refresh_token: 'next-refresh',
        expires_at: 4_000,
      },
      'previous-refresh'
    )

    assert.deepEqual(session, {
      access_token: 'next-access',
      refresh_token: 'next-refresh',
      expires_at: 4_000,
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

function createRuntimeConfig(
  sessionCachePath: string,
  airJellyAuthStoragePath: string
): AirJellyGatewayRuntimeConfig {
  return {
    gatewayUrl: 'https://gateway.example.test',
    supabaseUrl: 'https://supabase.example.test',
    supabaseAnonKey: 'anon',
    loginPort: 19877,
    sessionCachePath,
    airJellyAuthStoragePath,
    clientVersion: 'test',
  }
}
