import type { SkillMarketEntry } from '@velaros-ai/agent/protocol'

/**
 * 市场产物的领域面（用户视图按功能领域组织，收敛的是机制不是心智，蓝图 §8.4 / §3.5）。
 *
 * 三个市场页面照旧按领域分（技能页 / agents 页 / 插件页），但**下载与落盘走同一个安装器**。
 */
export type DesktopModMarketArea = 'skill' | 'agent'

/**
 * 市场条目声明的信任级 —— 与 mod manifest 的 `trust` 同值域（子集）。
 *
 * - `marketplace-signed`：随产物带 Ed25519 签名 sidecar，安装期过签名门（验签不过即拒装）。
 * - `local-dev`：**未签名产物**（旧市场那批裸 `.md`）。走免签名档是刻意的最小破坏路径，
 *   它**不冒充签名级**——设置页与市场卡都标「未签名来源」，用户看得见自己装的是什么。
 */
export type DesktopModMarketTrust = 'marketplace-signed' | 'local-dev'

/**
 * Desktop 市场条目：核心市场条目 + **唯一安装器的落盘事实**。
 *
 * 市场产物从此以 mod pack 形态落盘（版本化寻址 / 可回滚 / 两段式卸载），因此条目要多带
 * 三件事：落盘用的 `modId`、声明的信任级、以及已装 / 可回滚版本——「装了什么、能退回哪里」
 * 必须在市场页就看得见，不必跑去开发者视图的 mod 注册表页猜。
 */
export interface DesktopModMarketEntry extends Omit<SkillMarketEntry, 'install'> {
  /**
   * 进行中 / 失败态。
   *
   * 比核心类型多一个 `uninstalling`：市场产物现在**可以在市场页卸载**（两段式卸载走唯一安装器），
   * 借用「安装中」标签会当场说谎，因此把这一态显式画出来。
   */
  install?: {
    phase: 'installing' | 'uninstalling' | 'failed'
    error?: string
  }
  /** 该产物落盘后的 mod pack id（卸载 / 回滚按此 id 走唯一安装器）。 */
  modId: string
  /** 产物声明的信任级；`local-dev` = 未签名来源，不冒充签名级。 */
  trust: DesktopModMarketTrust
  /** 已装版本；未安装为 null。 */
  installedVersion: Nullable<string>
  /** 可回滚到的前一版本；无回滚窗口为 null。 */
  previousVersion: Nullable<string>
}

export interface DesktopModMarketCatalog {
  generatedAt: number
  /** 市场端点未配置时为 false：调用方据此禁用 / 隐藏市场入口，且不会发生网络请求。 */
  available: boolean
  entries: DesktopModMarketEntry[]
}
