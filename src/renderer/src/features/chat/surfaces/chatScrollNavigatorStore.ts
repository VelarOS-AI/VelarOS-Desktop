import { createChatScrollNavigatorVisibilityStore } from '@velaros-ai/ui/conversation'

/**
 * 侧边聊天里滚动导航栏的显隐位 —— **只服务于自带头部的宿主**。
 *
 * 判决：显隐由用户明说，默认收起（侧边栏窄，常驻的一列按钮压着正文），点头部的开关才出来。
 * 开关放在「属于这段对话」的那条头部里——浏览器空间的侧边聊天有，主聊天页没有（它的顶栏是
 * 整个应用的，不是这段对话的），所以主聊天页恒显示、不给开关。
 *
 * 状态实现由 Platform 会话包统一维护；Desktop 只在模块级创建本宿主实例，
 * 以便头部按钮与已经组装好的 `chatPane` 跨子树共享。侧边面板与浮窗互斥，一个实例即可。
 */
export const sideChatScrollNavigatorVisibilityStore = createChatScrollNavigatorVisibilityStore(true)
