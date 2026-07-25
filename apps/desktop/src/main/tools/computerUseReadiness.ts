import { computerHelperResolver } from '@velaros-ai/computer-runtime'
import { systemPreferences } from 'electron'

/**
 * Computer Use（桌面控制）运行态就绪判定，供工具门控同步调用。
 *
 * 两个前置：插件已安装并启用（带 venv 的平台包能被解析到），且系统权限已授予。
 * 任一不满足就视为不可用——门控据此把整类工具从运行态目录里剔除，模型看不到、
 * 也无法自助换入，避免它在没装插件/没给权限时反复撞运行态错误、空转烧轮次。
 *
 * 只做同步、廉价的判定：resolve() 走 fs 探测 + 缓存的 package.json；权限走 Electron
 * 原生同步查询。不在这里启动 sidecar；真正的启动/细粒度错误仍由 requireComputerAvailable 兜底。
 */
export function isComputerUseRuntimeReady(): boolean {
  // 插件未安装或被用户停用时 resolve() 返回 null。
  if (!computerHelperResolver.resolve()) return false
  return isDesktopPermissionsGranted()
}

/**
 * 桌面控制所需系统权限是否齐备。
 *
 * macOS 需要「屏幕录制」（截屏）与「辅助功能」（合成鼠标/键盘）双授权；sidecar 由本应用
 * 派生，TCC responsible process 即本应用，所以在主进程同步查询即可代表 sidecar 的授权态。
 * 非 macOS 没有对应 TCC 门，视为已授予。查询异常时不硬性阻断（返回 true），交由运行态兜底，
 * 避免因取不到状态而误把可用能力藏起来。
 */
function isDesktopPermissionsGranted(): boolean {
  if (process.platform !== 'darwin') return true
  try {
    const screenGranted = systemPreferences.getMediaAccessStatus('screen') === 'granted'
    const accessibilityGranted = systemPreferences.isTrustedAccessibilityClient(false)
    return screenGranted && accessibilityGranted
  } catch {
    // arch-guard:silent-catch-ok 系统权限探测异常按就绪放行，由后续实际调用报错
    return true
  }
}
