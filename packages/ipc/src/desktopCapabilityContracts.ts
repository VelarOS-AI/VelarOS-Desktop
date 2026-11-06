/**
 * Desktop product surfaces. Kernel treats this value as opaque metadata while
 * capability packages interpret their own injected runtime context.
 *
 * 注册身份在 Desktop 边界校验；Feature 可以贡献新的身份与现有绑定形态。
 */
export type DesktopCapabilityScope = string
