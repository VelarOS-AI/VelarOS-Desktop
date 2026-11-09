import type { BrowserViewportOptions } from '@velaros-ai/capabilities/browser/contracts'

/** 按 Platform 的尺寸与设备模式判定视口是否一致。 */
export function areBrowserViewportsEqual(
  left: LooseOptional<BrowserViewportOptions>,
  right: LooseOptional<BrowserViewportOptions>
): boolean {
  return (
    !!left &&
    !!right &&
    left.width === right.width &&
    left.height === right.height &&
    Boolean(left.mobile) === Boolean(right.mobile)
  )
}
