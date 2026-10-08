# Renderer

`src/renderer/src` 是渲染进程（React 19）。入口 `main.tsx` → `runtime/RootRuntime.tsx`（路由、配置、账号、i18n）→ `StartupSequence` → `App.tsx`（侧栏、顶栏、页面路由）。

| 目录                         | 放什么                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------- |
| `pages/`                     | 各页面与静态页表（`pages/registry`）：对话、后台任务、归档、个人、用量、设置                        |
| `features/`                  | 按功能组织的界面与状态：chat、project、browser、memory、codeViewer（含 `office` 预览）、onboarding… |
| `components/`                | 跨功能复用的 Desktop 组件：`business/`（带产品语义）、`shell/`、`settings/`、`chat/`                |
| `hooks/`                     | 聊天运行时与 store（`hooks/chat/runtime`）、设置、工作区等                                          |
| `runtime/`                   | 应用外壳运行时：账号、价格、会话投影、会话渲染槽                                                    |
| `ipc.ts`                     | renderer IPC facade `rendererIpc`                                                                   |
| `i18n/`、`styles/`、`utils/` | 文案、全局样式与 CSS Modules、无状态工具                                                            |

通用的会话界面与基础组件来自 `@velaros-ai/ui`（`/conversation`、`/product`、`/html-artifacts` 等），这里只放 Desktop 专属的组合与绑定。

## 约定

- 所有 IPC 调用经 `ipc.ts` 的 `rendererIpc`；`window.electron` 只在 `ipc.ts` 里出现。
- `components/business` 不引 `features/**`、`pages/**`，不直接调 IPC；副作用由调用方的 hook 传进来。
- 会话状态只在 `hooks/chat/runtime/models/chatStore.ts`（zustand）；会话写盘只经 `hooks/chat/runtime/hooks/useChatPersistence.ts`。

全局样式入口在 `styles/globalStyles.ts`，由 `main.tsx` 第一个导入；生产构建先链接它的样式块，组件样式随后加载。源码直接导入实际实现文件，单文件目录平铺到所属父目录。
