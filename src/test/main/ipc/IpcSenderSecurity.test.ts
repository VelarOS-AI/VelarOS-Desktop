/**
 * @test-meta
 * title: IPC Sender 来源校验
 * summary: 主进程 · IPC：验证高危 IPC 拒绝非应用来源的 renderer frame。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { IpcChannel } from '@velaros/ipc'

import { assertTrustedIpcSender } from '../../../main/ipc/SenderSecurity'

const TrustedOrigins = ['http://localhost:5173']

function senderFrame(url: string): Parameters<typeof assertTrustedIpcSender>[1] {
  return {
    senderFrame: { url },
    sender: { getURL: () => url },
  }
}

test('high risk IPC channels reject non application renderer origins', () => {
  assert.throws(
    () =>
      assertTrustedIpcSender(
        IpcChannel.Workbench_RunCommand,
        senderFrame('https://example.invalid/app'),
        { trustedOrigins: TrustedOrigins }
      ),
    /拒绝非可信 renderer 来源/
  )
})

test('high risk IPC channels accept trusted renderer origins', () => {
  assert.doesNotThrow(() =>
    assertTrustedIpcSender(
      IpcChannel.Workbench_SaveFile,
      senderFrame('http://localhost:5173/index.html'),
      { trustedOrigins: TrustedOrigins }
    )
  )
})

test('low risk IPC channels do not require sender origin admission', () => {
  assert.doesNotThrow(() =>
    assertTrustedIpcSender(
      IpcChannel.App_GetVersion,
      senderFrame('https://example.invalid/app'),
      { trustedOrigins: TrustedOrigins }
    )
  )
})
