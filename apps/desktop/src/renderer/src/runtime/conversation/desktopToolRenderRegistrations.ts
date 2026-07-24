import { ToolRenderRegistry } from '@velaros/conversation-ui'

import widgetToolRenderRegistration from '@components/debug/toolRenders/registrations/widget.tool-render'

/**
 * 宿主专属工具 renderer 注册——注入包内共享的 `ToolRenderRegistry` 单例。
 *
 * conversation-ui 的 `ToolCallBlock` 静态注册其余内建 renderer；widget 依赖 htmlPreview /
 * `@velaros/html-artifacts` 等宿主件（重耦合，不入包），故本体留 desktop 参考壳，经此在启动时
 * 追加注册。registration 内 renderer 仍在 React.lazy 之后——启动仅登记轻量元数据，不预加载 widget 实现。
 */
ToolRenderRegistry.registerRegistration(widgetToolRenderRegistration)
