import { isString, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { BrowserWindow, dialog } from 'electron'

import {
  DesktopModPermissionBroker,
  type ModPermissionPrompt,
  type ModPermissionPromptRequest,
} from '../../kernel/ModPermissionBroker'
import { DesktopModPermissionGrantStore } from '../../storage/kernel/ModPermissionGrantStore'

/**
 * Ring 0 权限 broker 的宿主装配 —— 「默认 deny」的**正规放行面**在这里接上电。
 *
 * 判定本体是纯的（{@link DesktopModPermissionBroker}，零 Electron），本文件只负责两件宿主活：
 * 把落盘账本接上，把「问用户」接到一个真实的模态对话框上。
 *
 * ## 为什么授权面是原生模态而不是聊天里的确认卡
 * broker 的唯一真实调用方是渲染层的一次按钮点击（`System_InvokeModCapability` → 壳 UI 贡献），
 * **没有回合、没有 execution**；而确认卡链路（`ExecutionInteractions.awaitConfirmation`）要一个
 * `executionId`。同仓早有同款判决留痕（游戏舞台宿主端口：「壳没有回合，弹不出确认卡」）。
 * 原生模态在这条路上恰好是对的形状：它挡在按钮的返回值前面（用户点按钮 → 卡住 → 授权 →
 * 能力真的执行），判定权 100% 留在主进程，且不需要为一次授权硬造一个合成 execution。
 */

const log = Log.tag('DesktopModPermissionBroker')

/**
 * 授权文案。
 *
 * 三句话必须齐：**谁**要权限、要**哪一位**、**为什么**。少了任何一句，用户就只能靠猜——
 * 而"看不懂就点同意"是权限对话框最常见的失效模式。
 */
function describePromptRequest(request: ModPermissionPromptRequest): {
  message: string
  detail: string
} {
  const operation = isString(request.details.operation) ? request.details.operation : null
  const trust = isString(request.details.trust) ? request.details.trust : null
  const detail = [
    request.reason,
    operation ? `操作：${operation}` : null,
    trust ? `来源信任级：${trust}` : null,
    '同意后本 mod 的这一位权限会被记住；可在设置 → 扩展的该 mod 权限行随时撤销。',
  ]
    .filter((line): line is string => !!line)
    .join('\n')
  return {
    message: `扩展「${request.modId}」请求权限「${request.permission}」`,
    detail,
  }
}

/**
 * 原生模态授权询问。
 *
 * **没有第三态**：关掉对话框、没有可用窗口、抛异常——全部映射成 `false`。这是 fail-closed 的
 * 落点，任何"模糊情况先放行"都会让默认 deny 变成默认 allow。
 */
class ElectronModPermissionPrompt implements ModPermissionPrompt {
  public async requestGrant(request: ModPermissionPromptRequest): Promise<boolean> {
    const { message, detail } = describePromptRequest(request)
    try {
      const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const options = {
        type: 'question' as const,
        buttons: ['拒绝', '同意'],
        // 默认落在「拒绝」：回车/ESC 都不该变成一次授权。
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: '扩展权限请求',
        message,
        detail,
      }
      const result = parent
        ? await dialog.showMessageBox(parent, options)
        : await dialog.showMessageBox(options)
      return result.response === 1
    } catch (error) {
      log.warn('mod_permission.prompt_failed', {
        modId: request.modId,
        permission: request.permission,
        error: AppError.getMessage(error),
      })
      return false
    }
  }
}

/**
 * 组装授权账本 + broker。
 *
 * `load()` 是异步的，而 `new Kernel(...)` 在装配期就要拿到 broker，因此这里**不等**它：
 * 账本未灌入时 `isGranted` 恒 false，最坏情况是启动极早期的一次能力调用多问用户一次
 * ——fail-closed 方向的降级。反过来（等盘上读完再建 Kernel）会把一次 IO 塞进启动关键路径。
 */
export function assembleModPermissions(ports: {
  /**
   * 调用方信任级回查（§15 分档执法的输入）。
   *
   * 交由装配方传入而不是在这里直连 `DesktopModService`：那个 service 依赖 Kernel，而 broker
   * 必须在 `new Kernel(...)` **之前**就位，直连会成环。装配方给的是延迟解引用的闭包。
   */
  resolveTrust: (modId: string) => Nullable<string>
}): {
  modPermissionGrantStore: DesktopModPermissionGrantStore
  modPermissionBroker: DesktopModPermissionBroker
} {
  const modPermissionGrantStore = new DesktopModPermissionGrantStore()
  const modPermissionBroker = new DesktopModPermissionBroker({
    grants: modPermissionGrantStore,
    prompt: new ElectronModPermissionPrompt(),
    resolveTrust: ports.resolveTrust,
    audit: (entry) => {
      log.info('mod.permission_decision', { ...entry })
    },
  })
  return { modPermissionGrantStore, modPermissionBroker }
}
