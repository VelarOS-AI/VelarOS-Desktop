import type { AuthGatePort } from '@velaros-ai/agent'
import { AppError } from '@velaros-ai/core/error'
import type { ChatProviderId } from '@velaros-ai/model'

/**
 * headless sidecar-host 的准入策略（`AuthGatePort` 的本宿主实现）。
 *
 * ## 为什么不是直接复用 `cloudSessionAccess`
 * Electron 组合根注入的是 {@link import('../../main/account/CloudSessionAccess').cloudSessionAccess}
 * ——「VelarOS Cloud 实时验证过的登录会话」。sidecar 没有组合 account 域（0003 裁决 1
 * 「云账号域后置」），所以那个单例上永远没有东西调 `setAuthenticated(true)`：直接复用它
 * 的效果是**任何发送都被拒**，包括用户自己的 API key。那会让 0003 §1 给 P2a 定的验收
 * （「壳内发起一轮真实模型对话」）在本波次结构上不可达。
 *
 * 平台侧的 `AuthGatePort` 文档对这种情况有明写：端口的语义是「当前进程是否处于**已授权
 * 运行态**」，并且「headless 或 BYOK 宿主可提供与其部署模型匹配的授权策略」。所以换实现
 * 不是绕过产品的登录门，正是这个端口存在的理由——两种宿主的部署模型本来就不同。
 *
 * ## 本宿主的部署模型
 * P2a 的 sidecar 是一台 **BYOK（自带密钥）headless 宿主**：模型凭据来自数据根里
 * `settings.json` 的 `providerRuntimeConfigs`（`config:set` 写入面），不经 VelarOS 账号。
 * 于是准入判据与裁决 1 的分界逐字对齐：
 *
 *  - **本地 API-key 形态** → 放行。凭据是否真的可用由模型层逐 provider 判定
 *    （`isRuntimeConfigured` / provider 探活），不由这道门代答——它代答不了，也不该。
 *  - **云托管形态（`velar` provider）** → **具名拒绝**。它要的是账号额度与云会话令牌，
 *    正是「后置」的那一域。这条拒绝不是形式主义：不写它的话，云 provider 会一路走到
 *    模型解析层才失败，错误文案指向「令牌缺失」，读的人查不到根因是「这一域还没点亮」。
 *
 * ## 这是一条可被推翻的产品姿态
 * 若产品裁决是「sidecar 也必须先登录 VelarOS」，改动只有一处：把本类换回
 * `cloudSessionAccess`（{@link SidecarChatExecution} 的注入点），其余一个字不动。
 * 把判据集中在这一个类里，就是为了让那次推翻是一行的事。
 */

/**
 * 云托管 provider 的 id。
 *
 * 产品各处写的是字面量 `'velar'`（`PureChatExecutionService` 的路由分支、
 * `AuxiliaryModelRuntime` 的额度判定等），模型包没有导出常量。这里起一个名字是为了让
 * 「这道门拦的是哪一家」在读的时候不必猜；值必须与那些字面量保持一致。
 */
const ManagedCloudProviderId: ChatProviderId = 'velar'

class SidecarAuthGate implements AuthGatePort {
  /**
   * @param readEffectiveProvider 读当前生效的 chat provider（`ConfigService.chatConfig.provider`）。
   *   传函数而不是值：配置可以在进程存活期间被 `config:set` 改写，抓一次快照会让这道门
   *   一直按启动时的 provider 判定。
   */
  constructor(private readonly readEffectiveProvider: () => ChatProviderId) {}

  public assertAuthenticated(): void {
    if (this.readEffectiveProvider() !== ManagedCloudProviderId) return

    throw new AppError(
      'AUTH',
      `当前配置的模型 provider 是云托管形态（${ManagedCloudProviderId}），它要 VelarOS 账号额度与云会话令牌；` +
        'headless sidecar-host 未组合 account 域（0003 裁决 1「云账号域后置」），无法取得。' +
        '本波次请在设置里改用自带 API key 的 provider（经 config:set 写入 ' +
        'system.providerRuntimeConfigs），或等 account 域点亮的那一波。',
      undefined,
      { provider: ManagedCloudProviderId }
    )
  }
}

export { ManagedCloudProviderId, SidecarAuthGate }
