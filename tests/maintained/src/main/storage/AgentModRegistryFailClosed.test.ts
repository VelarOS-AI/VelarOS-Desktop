// 用途：锁死 mod 注册表读取的 fail-closed 判决——「文件不存在」照常回落空表（首次启动），
// 「文件损坏」必须抛错而不是回落空表（否则半截 JSON 会把全部安装态一次清空），
// 以及注册表落盘必须是原子写（临时文件 + rename，不留半截 JSON）。
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { DesktopAgentModPackStore } from '../../../../../src/main/kernel/storage/AgentModPackStore'

const RegistryFileName = 'registry.json'

function createStore(packsDirectory: string): DesktopAgentModPackStore {
  return new DesktopAgentModPackStore(packsDirectory, join(packsDirectory, RegistryFileName))
}

void describe('mod 注册表读取的 fail-closed 判决', () => {
  void test('注册表文件不存在：回落空表，首次启动照常', async () => {
    const packsDirectory = mkdtempSync(join(tmpdir(), 'velaros-mod-registry-missing-'))
    try {
      assert.deepEqual(await createStore(packsDirectory).list(), [])
    } finally {
      rmSync(packsDirectory, { recursive: true, force: true })
    }
  })

  void test('注册表是半截 JSON：抛错，绝不当成空表', async () => {
    const packsDirectory = mkdtempSync(join(tmpdir(), 'velaros-mod-registry-corrupt-'))
    try {
      // 直写被中途杀死后盘上会留下的形状。
      writeFileSync(
        join(packsDirectory, RegistryFileName),
        '{\n  "installed": {\n    "demo.mod": { "activeVer',
        'utf8'
      )
      await assert.rejects(createStore(packsDirectory).list(), /已拒绝以空表继续/u)
    } finally {
      rmSync(packsDirectory, { recursive: true, force: true })
    }
  })

  void test('注册表顶层不是对象：抛错，绝不当成空表', async () => {
    const packsDirectory = mkdtempSync(join(tmpdir(), 'velaros-mod-registry-shape-'))
    try {
      writeFileSync(join(packsDirectory, RegistryFileName), '[]', 'utf8')
      await assert.rejects(createStore(packsDirectory).list(), /已拒绝以空表继续/u)
    } finally {
      rmSync(packsDirectory, { recursive: true, force: true })
    }
  })

  void test('停用某 mod：注册表原子落盘，不留临时文件且能原样读回', async () => {
    const packsDirectory = mkdtempSync(join(tmpdir(), 'velaros-mod-registry-write-'))
    try {
      await createStore(packsDirectory).setEnabled('demo.mod', false)
      const persisted: unknown = JSON.parse(
        readFileSync(join(packsDirectory, RegistryFileName), 'utf8')
      )
      assert.deepEqual(persisted, { disabled: ['demo.mod'] })
      // 原子写的临时文件必须已被 rename 走，不能残留在安装根下。
      assert.deepEqual(
        readdirSync(packsDirectory).filter((entry) => entry.endsWith('.tmp')),
        []
      )
    } finally {
      rmSync(packsDirectory, { recursive: true, force: true })
    }
  })
})
