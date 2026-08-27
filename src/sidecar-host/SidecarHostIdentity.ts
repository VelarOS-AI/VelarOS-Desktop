import { isNonBlankString } from '@velaros-ai/core'

/**
 * sidecar-host 自身的身份事实（当前只有版本号）。
 *
 * 成品 bundle 旁边没有 package.json 可读（payload 只是一个 `main.js`），所以版本号由
 * `build:sidecar` 用 bundler define 把 `process.env.VELAROS_SIDECAR_APP_VERSION` 换成根
 * package.json 的字面量。裸跑 TS（测试、`velar dev`）时它退回真实环境变量。
 *
 * 单点存放的理由：它同时是 `app:get-version` 通道的答案与 headless `electron` 替身里
 * `app.getVersion()` 的答案，两处必须是同一个值——否则锁文件里写的版本和通道报的版本
 * 会在同一次运行里对不上。
 */

/** 版本号缺省串；与 Electron 侧 `safeAppVersion()` 的缺省一致。 */
const UnknownAppVersion = 'unknown'

/** 解析 sidecar-host 报告的应用版本号。 */
function resolveSidecarAppVersion(): string {
  const injected = process.env.VELAROS_SIDECAR_APP_VERSION
  return isNonBlankString(injected) ? injected : UnknownAppVersion
}

export { resolveSidecarAppVersion, UnknownAppVersion }
