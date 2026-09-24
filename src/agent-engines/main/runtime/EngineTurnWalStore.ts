// 域：外部引擎 turn WAL 的**持久化读写源**（storage 层——主进程的文件访问只在这里发生）。
//     把「读回原始行 / 追加一行 / 整份原子重写 / 删除」这一持久化关注点隔在账本逻辑之外：
//     `EngineSessionLedger` 只做折叠、串行化与不变量，零 fs，由本文件供其注入。
//
// 两种写各有判据：**追加**用于每一次补写（追加是文件系统上最接近原子的写，崩溃最多留半行，
// 由账本解析时按坏行跳过）；**整份重写**只在压缩时用，走 FilePersistence 的原子写（temp → rename），
// 绝不留半份 WAL。文件不存在才是空账本；文件存在却读失败必须 fail-closed 抛出——返回空等于
// 悄悄丢掉一条会话的全部恢复信息，随后还可能把引擎会话误判为无挂起审批。
import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile, rm } from 'node:fs/promises'
import { dirname } from 'node:path'

// 端口类型走具体模块而非 barrel：type-only import 编译期即擦除，不会和账本形成运行时环。
import type { EngineTurnWalStore } from '@agent-engines/main/runtime/EngineSessionLedger'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { writeTextFileAtomically } from '@velaros-ai/core/utils/FilePersistence'

import { storagePathService } from '@main/platform/bootstrap/assembly/SharedResources'

const log = Log.tag('EngineTurnWalStore')

/** 用 member `engine/` 分区建引擎 turn WAL 读写源（账本的注入端口实现）。 */
export function createEngineTurnWalStore(
  resolvePath: (velarSessionId: string) => string = (velarSessionId) =>
    storagePathService.getSessionEngineTurnWalPath(velarSessionId)
): EngineTurnWalStore {
  return {
    async readLines(velarSessionId) {
      const path = resolvePath(velarSessionId)
      if (!existsSync(path)) return []
      try {
        const raw = await readFile(path, 'utf-8')
        return raw.split('\n').filter((line) => line.trim().length > 0)
      } catch (error) {
        log.warn('引擎 turn WAL 读取失败，已 fail-closed', { velarSessionId, error })
        throw new AppError('EXECUTION_FAILED', '引擎 turn WAL 无法读取，已拒绝继续执行。', error, {
          velarSessionId,
        })
      }
    },
    async appendLine(velarSessionId, line) {
      const path = resolvePath(velarSessionId)
      // 父目录按需物化：读路径不该因为「还没跑过引擎」而凭空造出一个空目录。
      await mkdir(dirname(path), { recursive: true })
      await appendFile(path, line, 'utf-8')
    },
    async replaceLines(velarSessionId, lines) {
      await writeTextFileAtomically(resolvePath(velarSessionId), lines.join(''))
    },
    async remove(velarSessionId) {
      await rm(resolvePath(velarSessionId), { force: true })
    },
  }
}
