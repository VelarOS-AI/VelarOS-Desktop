// 域：WS2 阶段 C 会话账本**只读读取源**（storage 层——持久化文件访问归此处）。把「账本文件是否存在 +
//     全量 entry 读回」这一持久化关注点隔在读路径装配器之外：装配器只做对照逻辑、零 fs，本文件供其注入。
//
// 只读纪律：`readLedgerFile` 是 SessionStore 引擎的纯读（缺文件返回空、尾行容忍），**不建档、不开 append
// handle**；缺席用 `existsSync` 区分「文件不存在（no-ledger 回退）」与「文件存在但空账本」。
import { existsSync } from 'node:fs'

import { readLedgerFile, type SessionLedgerLocator } from '@velaros-ai/agent'

import type { MirrorSidecarStore, SessionLedgerReadSource } from '../../chat/ledger'

/** 用数据根 locator 建账本只读读取源（读路径装配器的注入端口实现）。 */
export function createSessionLedgerReadSource(
  locator: SessionLedgerLocator,
  sidecarStore: MirrorSidecarStore
): SessionLedgerReadSource {
  return {
    async read(sessionId) {
      const path = locator.resolveLedgerPath(sessionId)
      // 只有当前版本 sidecar 才证明影子账本由现行终态/回卷语义完整提交。旧版或缺失 sidecar
      // 对读路径等价于无账本，稍后由镜像保存链 clean rebuild，不能把已知不可信影子数据报成产品 drift。
      if (!(await sidecarStore.load(sessionId)))
        return { present: false, entries: [], truncatedTail: false }
      // 缺席 → 直接快照路径（非 drift）；存在才读回 entry 与快照对照。
      if (!existsSync(path)) return { present: false, entries: [], truncatedTail: false }
      const read = await readLedgerFile(path)
      // P1-6：如实透出尾行截断标志（尾行截断 ≠ content drift），不再丢弃。
      return { present: true, entries: read.entries, truncatedTail: read.truncatedTail }
    },
  }
}
