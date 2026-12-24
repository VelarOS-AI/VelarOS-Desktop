// 用途：按产品安装布局选择 Windows 启动器位置。
import {
  buildWindowsElectronNodeLauncher as build,
  verifyPackagedWindowsNode as verify,
} from '@velaros-ai/host-build/windowsNode'
export {
  verifyWindowsNativeNpm,
  installLegacyWindowsNodeLauncher,
  windowsElectronNodeBuilderConfig,
} from '@velaros-ai/host-build/windowsNode'
export function buildWindowsElectronNodeLauncher(root, resources) {
  return build(root, resources, { executableName: 'VelarOS.exe', legacyPath: false })
}
export function verifyPackagedWindowsNode(executable) {
  return verify(executable, true)
}
