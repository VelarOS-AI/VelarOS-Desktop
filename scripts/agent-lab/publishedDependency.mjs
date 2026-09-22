// 用途：验证 Agent Lab 的正式包边界、最低协议版本与实际安装版本，允许兼容升级。
import { semver } from 'bun'

// 从该版本起，Agent Lab 的依赖闭包使用 Project 2.0 工具协议。
const MinimumAgentLabVersion = '0.1.4'
const PublishedRangePattern = /^\^(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/u

export function assertPublishedAgentLabDependency(declaredRange, installedVersion) {
  const rangeMatch = typeof declaredRange === 'string' && declaredRange.match(PublishedRangePattern)
  if (!rangeMatch || !semver.satisfies(rangeMatch[1], `>=${MinimumAgentLabVersion}`)) {
    throw new Error(`Agent Lab 必须声明正式版本范围，最低支持 ^${MinimumAgentLabVersion}。`)
  }
  if (typeof installedVersion !== 'string' || !semver.satisfies(installedVersion, declaredRange)) {
    throw new Error(`Agent Lab 实际安装版本 ${installedVersion} 不满足声明 ${declaredRange}。`)
  }
}
