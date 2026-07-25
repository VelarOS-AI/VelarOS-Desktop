import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { isNumber, isString, stringifyPretty } from '@velaros-ai/core'
import { logRuntime } from '@velaros-ai/core/logger'
import { app } from 'electron'

import { storagePathService } from './PathService'

/**
 * 数据根 schema 版本门（代际门）。
 *
 * 约束：旧版本进程绝不能写碎更新版本写下的数据根格式。数据根放一枚代际标记
 * `<数据根>/run/schema-generation.json`（代际号 + 写入方版本），启动期比对：
 *
 *   - 根代际 > 本进程支持代际 → 拒写 + 原生对话框退出（防旧进程打碎新格式数据）；
 *   - 根代际 ≤ 本进程支持代际 / 文件缺失 → 放行；迁移落定后 {@link commit} 升/写代际；
 *   - 标记文件存在但损坏 → 保守拒写（无法判定数据格式，宁可不写）。
 *
 * 这是比 SQLite 迁移号更粗的一层「整个数据根格式」代际门：破坏性数据根格式变更时
 * `SUPPORTED_SCHEMA_GENERATION` +1。与 {@link DataRootLock}（run/velaros.lock）同目录同风格；
 * 前者拦并发写者（liveness，陈锁可覆盖），本门拦格式代际（safety，损坏即拒写），刻意相反。
 *
 * 拒写状态经 {@link isWritable} 暴露：即使 Desktop 已在 Bootstrap 弹框退出，ConfigStore
 * 读路径的 normalization 写回（settings.json 隐性写盘）仍要靠它拦住，防任何窗口内写脏新格式。
 */

/** 数据根运行期目录名（与 DataRootLock 同）。 */
const RUNTIME_DIR_NAME = 'run'
/** 代际标记文件名。 */
const GENERATION_FILE_NAME = 'schema-generation.json'
/** 本进程支持的数据根格式代际。破坏性数据根格式变更时 +1。 */
const SUPPORTED_SCHEMA_GENERATION = 1

interface SchemaGenerationRecord {
  /** 数据根格式代际号（只进不退）。 */
  generation: number
  /** 写下该代际的进程 app 版本，仅用于诊断展示。 */
  writerVersion: string
}

type SchemaGenerationReadResult =
  | { readonly kind: 'absent' }
  | { readonly kind: 'record'; readonly record: SchemaGenerationRecord }
  | { readonly kind: 'corrupt' }

type SchemaGenerationAssessment =
  | { readonly blocked: false }
  | {
      readonly blocked: true
      readonly reason: 'ahead' | 'corrupt'
      readonly rootGeneration: Nullable<number>
      readonly writerVersion: string
      readonly supportedGeneration: number
    }

class DataRootSchemaGuard {
  private readonly log = logRuntime.tag('DataRootSchemaGuard')
  /** 评估判定为不兼容后置位；一经置位本进程对数据根只读。 */
  private blocked = false
  /** commit 幂等：每进程只落定一次代际。 */
  private committed = false

  /**
   * 启动期评估代际标记，须在触碰任何数据（迁移 / 写盘）之前调用。
   *
   * 根代际高于本进程或标记损坏 → 置位阻塞并返回 blocked（调用方弹原生对话框后退出）。
   */
  public evaluate(): SchemaGenerationAssessment {
    const read = this.readGenerationFile()

    if (read.kind === 'corrupt') {
      this.blocked = true
      return {
        blocked: true,
        reason: 'corrupt',
        rootGeneration: null,
        writerVersion: 'unknown',
        supportedGeneration: SUPPORTED_SCHEMA_GENERATION,
      }
    }

    if (read.kind === 'record' && read.record.generation > SUPPORTED_SCHEMA_GENERATION) {
      this.blocked = true
      return {
        blocked: true,
        reason: 'ahead',
        rootGeneration: read.record.generation,
        writerVersion: read.record.writerVersion,
        supportedGeneration: SUPPORTED_SCHEMA_GENERATION,
      }
    }

    return { blocked: false }
  }

  /** 数据根当前是否允许本进程写入。阻塞后恒为 false（含 ConfigStore 隐性写回）。 */
  public isWritable(): boolean {
    return !this.blocked
  }

  /**
   * 迁移成功后落定代际。
   *
   * 缺失 → 初始化为本进程代际；旧代际 → 升到本进程代际；已是本进程代际 → 幂等跳过。
   * 阻塞态不写（数据根属于更新版本，本进程无权升代际）。
   */
  public commit(): void {
    if (this.blocked || this.committed) return

    const read = this.readGenerationFile()
    if (read.kind === 'record' && read.record.generation === SUPPORTED_SCHEMA_GENERATION) {
      this.committed = true
      return
    }

    try {
      this.writeGenerationFile({
        generation: SUPPORTED_SCHEMA_GENERATION,
        writerVersion: safeAppVersion(),
      })
      this.committed = true
    } catch (error) {
      // 落定失败不阻断启动：下次启动重试；此刻数据兼容（未阻塞），只是标记未更新。
      this.log.warn('failed to commit data root schema generation', { error })
    }
  }

  /** 拼接代际文件路径并确保 run/ 目录存在。 */
  private resolveGenerationFilePath(): string {
    const runtimeDir = join(storagePathService.getDataRootDir(), RUNTIME_DIR_NAME)
    if (!existsSync(runtimeDir)) {
      mkdirSync(runtimeDir, { recursive: true })
    }
    return join(runtimeDir, GENERATION_FILE_NAME)
  }

  private readGenerationFile(): SchemaGenerationReadResult {
    const path = this.resolveGenerationFilePath()
    if (!existsSync(path)) return { kind: 'absent' }

    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      const generation = parsed.generation
      if (!isNumber(generation) || !Number.isInteger(generation) || generation < 1) {
        // 标记存在但代际号不可解析：无法判定数据格式，按损坏保守拒写。
        this.log.warn('data root schema generation unparseable, treating as incompatible', { path })
        return { kind: 'corrupt' }
      }
      return {
        kind: 'record',
        record: {
          generation,
          writerVersion:
            isString(parsed.writerVersion) ? parsed.writerVersion : 'unknown',
        },
      }
    } catch (error) {
      this.log.warn('data root schema generation file unreadable, treating as incompatible', {
        error,
      })
      return { kind: 'corrupt' }
    }
  }

  private writeGenerationFile(record: SchemaGenerationRecord): void {
    writeFileSync(
      this.resolveGenerationFilePath(),
      `${stringifyPretty(record)}\n`,
      'utf8'
    )
  }
}

function safeAppVersion(): string {
  try {
    return app.getVersion()
  } catch {
    // arch-guard:silent-catch-ok app.getVersion 在早期启动阶段可能不可用，unknown 是显式缺省
    return 'unknown'
  }
}

export const dataRootSchemaGuard = new DataRootSchemaGuard()
export { SUPPORTED_SCHEMA_GENERATION }
export type { DataRootSchemaGuard, SchemaGenerationAssessment }
