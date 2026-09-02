/**
 * 域：引擎输入区能力的**读取面**——静态声明直读 descriptor，运行态模型目录带缓存问引擎。
 *
 * ## 为什么劈成两个入口（静态 / 运行态）
 * 输入区首帧不能等一次 CLI spawn。静态声明（有哪些控件、闭集控件的取值域、目标模式怎么落）
 * 是纯数据、同步可得；模型目录必须真去问引擎（Claude 的 `supportedModels()` / Codex 的
 * `model/list`），可能起进程、可能未登录。合成一个入口就等于让每次打开输入区都赌一次进程启动。
 *
 * ## 为什么不给静态型号兜底表
 * 手抄一份型号清单当天就会过期，而「显示了一个引擎其实没有的型号」比「暂时没有模型选择器」
 * 坏得多——前者会让整轮起不来且看不出为什么。取不到就 `available: false`，UI 整格不渲染。
 */
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { getEngineDescriptor } from './descriptors'
import { EngineDriver } from './EngineDriver'
import { resolveEngineErrorText } from './engineLocalizedText'
import { getEnginePluginRuntimeDescriptor } from './pluginRuntimeDescriptor'
import type { EngineComposerDeclaration, EngineId, EngineModelCatalog } from './types'

const log = Log.tag('EngineComposerCapabilities')

/**
 * 模型目录缓存时长。
 *
 * 取 10 分钟而不是「永久」：用户可能中途登录、升级 CLI 或换订阅档，型号集会变。取 10 分钟而不是
 * 「每次都问」：Claude 侧没有「不起会话只查目录」的入口，每次问都要 spawn 一次 CLI。
 */
const ModelCatalogTtlMs = 10 * 60 * 1000

/**
 * **失败**结果的缓存时长（负缓存）。
 *
 * 判决（第四轮 ⑥ 的关联欠账）：上一版刻意只缓存成功那一次，理由是「登录完立刻回来别白等一个
 * TTL」。代价没算：未登录 / 未安装的引擎会话**每次挂载输入区都重新 spawn 一次 CLI 探针**
 * （claude 侧 `listModels` 要起一条最小空转 query）——切会话、切标签、重挂组件各一次。这既是
 * 几秒的延迟，也是持续的 CPU 与发热，而用户当前的第一约束就是别让机器过热。
 *
 * 60 秒是两头的折中：把「反复挂载」压成每分钟至多一次，同时「去登录再回来」最多白等一分钟。
 * 设置页/重试入口传 `refresh: true` 直接绕过它，不必等。
 */
const ModelCatalogFailureTtlMs = 60 * 1000

interface CachedCatalog {
  catalog: EngineModelCatalog
  readAt: number
}

/** 引擎输入区能力读取器（进程内单例；只读探针，不持有会话）。 */
export class EngineComposerCapabilityReader {
  private readonly catalogs = new Map<EngineId, CachedCatalog>()
  /** 同一引擎的并发请求合并成一次探测：输入区首帧常常同时问多次。 */
  private readonly inflight = new Map<EngineId, Promise<EngineModelCatalog>>()

  /** 静态声明：同步、纯数据、无副作用。 */
  public readDeclaration(engineId: EngineId): EngineComposerDeclaration {
    return getEngineDescriptor(engineId).composer
  }

  /**
   * 运行态模型目录。
   *
   * `refresh` 为真时绕过缓存（设置页/重试按钮用）。失败**不抛**：回一份 `available: false`
   * 的目录，让输入区少一格控件而不是整块崩掉。
   */
  public async listModels(engineId: EngineId, refresh = false): Promise<EngineModelCatalog> {
    const cached = this.catalogs.get(engineId)
    // 成功与失败两条 TTL：失败也缓存（否则未登录的引擎会话每次挂载都 spawn 一次 CLI），
    // 但只缓存一分钟（否则「去登录再回来」要白等十分钟）。判据全文见两个常量的注释。
    const ttl = cached?.catalog.available ? ModelCatalogTtlMs : ModelCatalogFailureTtlMs
    if (!refresh && cached && Date.now() - cached.readAt < ttl) return cached.catalog

    const existing = this.inflight.get(engineId)
    if (existing) return existing

    const probe = this.probeModels(engineId).then((catalog) => {
      this.catalogs.set(engineId, { catalog, readAt: Date.now() })
      this.inflight.delete(engineId)
      return catalog
    })
    this.inflight.set(engineId, probe)
    return probe
  }

  private async probeModels(engineId: EngineId): Promise<EngineModelCatalog> {
    // 一次性 driver：只用来问目录，问完立刻关。会话 driver 归 EngineSessionService 独占，
    // 借它的实例来查目录会把「一条会话一个 driver」这条判决弄脏。
    const driver = new EngineDriver(getEnginePluginRuntimeDescriptor(engineId))
    try {
      return await driver.listModels()
    } catch (error) {
      log.warn('engine model catalog unavailable', { engineId, reason: AppError.getMessage(error) })
      // `reason` 是用户可见的那行禁用诊断，因此是多语：Velar 自己写的错误带多语（`NOT_FOUND` 等），
      // CLI / 第三方库的原文按引擎原文透传（第五轮 ③）。
      return { engineId, available: false, reason: resolveEngineErrorText(error), models: [] }
    } finally {
      // 收尾失败只记账不改结论：目录已经拿到（或已判不可用），关不掉的一次性进程不该反过来
      // 把结果改写成失败。
      try {
        await driver.close()
      } catch (error) {
        log.debug('engine model catalog probe close failed', {
          engineId,
          reason: AppError.getMessage(error),
        })
      }
    }
  }
}

let reader: Nullable<EngineComposerCapabilityReader> = null

export function getEngineComposerCapabilityReader(): EngineComposerCapabilityReader {
  if (!reader) reader = new EngineComposerCapabilityReader()
  return reader
}
