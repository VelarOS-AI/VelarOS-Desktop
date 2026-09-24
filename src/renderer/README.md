# Renderer

`src/renderer/src` 是渲染进程（React 19）。入口 `main.tsx` → `runtime/RootRuntime.tsx`（路由、配置、账号、i18n）→ `StartupSequence` → `App.tsx`（侧栏、顶栏、页面路由）。

| 目录                         | 放什么                                                                                                      |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pages/`                     | 各页面与静态页表（`pages/registry`）：对话、后台任务、归档、个人、用量、设置                                |
| `features/`                  | 按功能组织的界面与状态：chat、system、project、browser、memory、codeViewer（含 `office` 预览）、onboarding… |
| `components/`                | 跨功能复用的 Desktop 组件：`business/`（带产品语义）、`shell/`、`settings/`、`account/`、`chat/`            |
| `hooks/`                     | 聊天运行时与 store（`hooks/chat/runtime`）、设置、工作区等                                                  |
| `runtime/`                   | 应用外壳运行时：账号、价格、会话投影、会话渲染槽                                                            |
| `ipc/`                       | renderer IPC facade `rendererIpc`                                                                           |
| `i18n/`、`styles/`、`utils/` | 文案、全局样式、无状态工具                                                                                  |

通用的会话界面与基础组件来自 `@velaros-ai/ui`（`/conversation`、`/product`、`/html-artifacts` 等），这里只放 Desktop 专属的组合与绑定。

## 约定

- 所有 IPC 调用经 `ipc/` 的 `rendererIpc`；`window.electron` 只在 `ipc/` 里出现。
- `components/business` 不引 `features/**`、`pages/**`，不直接调 IPC；副作用由调用方的 hook 传进来。
- 会话状态只在 `hooks/chat/runtime/models/chatStore.ts`（zustand）；会话写盘只经 `hooks/chat/runtime/hooks/useChatPersistence.ts`。
- 浏览器空间接回当前 Platform 之前，浏览器相关界面统一按 `BrowserWorkspaceConnected` 隐藏。
