/**
 * @test-meta
 * title: CDP 环境模拟共享逻辑
 * summary: 主进程 · 浏览器基础设施：嵌入式 webview 与外部 CDP 共用的 Emulation/Network 命令合成。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  applyCdpEmulation,
  createDefaultCdpEmulationState,
} from '@velaros/browser-runtime'

function recorder() {
  const calls: Array<{ method: string; params?: Record<string, unknown> }> = []
  const send = async (method: string, params?: Record<string, unknown>) => {
    calls.push({ method, params })
    return undefined
  }
  return { calls, send }
}

test('applyCdpEmulation sends media/timezone/locale/geo/cpu/network commands and evolves state', async () => {
  const { calls, send } = recorder()
  const state = await applyCdpEmulation(send, createDefaultCdpEmulationState(), {
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    timezoneId: 'Asia/Shanghai',
    locale: 'zh-CN',
    geolocation: { latitude: 31.23, longitude: 121.47, accuracy: 10 },
    cpuThrottlingRate: 4,
    networkThrottling: 'slow-3g',
  })

  const methods = calls.map((c) => c.method)
  assert.deepEqual(methods, [
    'Emulation.setEmulatedMedia',
    'Emulation.setTimezoneOverride',
    'Emulation.setLocaleOverride',
    'Emulation.setGeolocationOverride',
    'Emulation.setCPUThrottlingRate',
    'Network.emulateNetworkConditions',
  ])
  assert.equal(state.colorScheme, 'dark')
  assert.equal(state.cpuThrottlingRate, 4)
  assert.equal(state.networkThrottling, 'slow-3g')
  assert.deepEqual(state.geolocation, { latitude: 31.23, longitude: 121.47, accuracy: 10 })
  // slow-3g 预设:2000ms 延迟
  const netCall = calls.find((c) => c.method === 'Network.emulateNetworkConditions')
  assert.equal(netCall?.params?.latency, 2000)
  assert.equal(netCall?.params?.offline, false)
})

test('applyCdpEmulation only sends commands for present options and clamps cpu rate', async () => {
  const { calls, send } = recorder()
  const state = await applyCdpEmulation(send, createDefaultCdpEmulationState(), {
    cpuThrottlingRate: 99, // 超上限被 clamp 到 20
  })
  assert.deepEqual(calls.map((c) => c.method), ['Emulation.setCPUThrottlingRate'])
  assert.equal(state.cpuThrottlingRate, 20)
  assert.equal(calls[0]?.params?.rate, 20)
})

test('applyCdpEmulation respects offline flag when synthesizing network conditions', async () => {
  const { calls, send } = recorder()
  await applyCdpEmulation(
    send,
    createDefaultCdpEmulationState(),
    { networkThrottling: 'fast-4g' },
    true // offline
  )
  const netCall = calls.find((c) => c.method === 'Network.emulateNetworkConditions')
  assert.equal(netCall?.params?.offline, true)
  assert.equal(netCall?.params?.latency, 165)
})

test('applyCdpEmulation rejects out-of-range geolocation', async () => {
  const { send } = recorder()
  await assert.rejects(
    () =>
      applyCdpEmulation(send, createDefaultCdpEmulationState(), {
        geolocation: { latitude: 200, longitude: 0 },
      }),
    /latitude/
  )
})
