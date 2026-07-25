// 域：WS2 阶段 B 影子镜像 **sidecar 只读/写源**（storage 层——持久化文件访问归此处）。把「sidecar 文件读回 +
//     原子写盘」这一持久化关注点隔在镜像逻辑之外：镜像只做身份账逻辑、零 fs，本文件供其注入。
//
// 写入走 `@velaros-ai/core/utils/FilePersistence` 的原子写（temp → rename），绝不留半截 sidecar；读回缺失/解析失败
// 一律当「无 sidecar」（返回 null），交镜像开档逻辑走迁移/新建。sidecar 路径由账本 locator 推导（`.jsonl` 并列 `.mirror.json`）。
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

import { type SessionLedgerLocator } from '@velaros-ai/agent-runtime'
import { Log } from '@velaros-ai/core'
import { writeJsonFileAtomically } from '@velaros-ai/core/utils/FilePersistence'

import {
  deriveSidecarPath,
  type MirrorSidecarStore,
  parseSidecarSnapshot,
} from '../../chat/ledger'

const log = Log.tag('MirrorSidecarStore')

/** 用数据根 locator 建影子镜像 sidecar 只读/写源（镜像的注入端口实现）。 */
export function createMirrorSidecarStore(locator: SessionLedgerLocator): MirrorSidecarStore {
  const pathOf = (sessionId: string) => deriveSidecarPath(locator.resolveLedgerPath(sessionId))
  return {
    async load(sessionId) {
      const path = pathOf(sessionId)
      if (!existsSync(path)) return null
      let raw: string
      try {
        raw = await readFile(path, 'utf-8')
      } catch (error) {
        // 读失败=视作无 sidecar（镜像走迁移/新建，非致命观察者）；仅记账不抛。
        log.warn('mirror sidecar read failed; treating as absent', { sessionId, error })
        return null
      }
      return parseSidecarSnapshot(sessionId, raw)
    },
    async save(sessionId, snapshot) {
      // 原子写（FilePersistence：mkdir + temp + rename）——绝不留半截 sidecar。
      await writeJsonFileAtomically(pathOf(sessionId), snapshot)
    },
  }
}
