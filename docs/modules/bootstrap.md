# 主进程启动与装配

## 模块范围

- 代码目录：`src/main/platform/bootstrap/**`、`application/{runtime,state,services}/**`、`domain/{types,rules}/**`、`adapters/**`、`infrastructure/**`、`utils/**`。
- Electron 入口：`src/main/platform/index.ts`；正式构建与 devFast 均输出 `build/electron/main/index.mjs`。

## 职责

- 创建主进程长生命周期对象图。
- 通过 `platform/bootstrap/assembly/ConversationAssembly.ts` 组装主聊天配置与会话运行时，应用服务持有其生命周期。
- 从 `src/mods/identityCatalog.ts` 读取跨进程纯身份闭集，由 main 侧 `src/mods/catalog.ts`
  选择 bundled pack / release 工厂，再通过各 Mod `main/index.ts` 导出的
  `main/contribution.ts` 装配其
  service、runtime、storage adapter 与 tool-context contribution。
- 统一装配 Host service、runtime、tool registry、agent runner 和 package providers。
- 负责 warmup、IPC adapter 注册和 dispose。
- 维护 Electron 主进程启动时的全局生命周期。
- 按发行清单装配 Browser 等随包 Mod；Scheduled Tasks 作为官方可安装 Mod 在正式发行默认不携带，
  未安装/未激活时不得注册其 main contribution。
- 从同一 catalog 选择 System、Project、Browser、Memory、Web Search、
  Office、Flagged Tasks、Image Generation、Video Generation 与 Scheduled Tasks；main 与 renderer
  main/renderer contribution catalog 必须与 `identityCatalog.ts` 同构；renderer 不得为了
  同构校验导入会物化 manifest/bindings 的 `catalog.ts`。
- 开发引擎编排由 Host 装配；Claude Agent 与 ChatGPT 由各自插件的唯一生命周期注册运行时。

## 不负责

- 不写业务规则。
- 不写工具 schema。
- 不直接实现 SQL、文件读写、模型调用。
- 不把 feature runtime 反向导出成隐藏全局单例。
- 不在 `src/main` 重建已经归属 `src/mods/<id>/main` 的业务目录。

## 入口文件

- `platform/index.ts`、`platform/bootstrap/runtime/application.ts`：Electron ESM 入口与启动组装。
- `platform/utils/application.ts`：纯环境配置和应用显示身份；`domain/rules/AccountRouting.ts` 校验 Cloud 地址。
- `platform/bootstrap/runtime/ApplicationRuntime.ts`、`ApplicationEnvironment.ts`、`MainServices.ts`、`Lifecycle.ts`：启动、环境、服务预热和关闭。
- `platform/bootstrap/assembly/Composition.ts`：主进程对象图编排入口；同目录按装配关系放配置、账号、聊天、Hook、资源和工作区接线。
- `platform/bootstrap/ipc.ts`：应用 IPC 的唯一注册入口；`platform/adapters/ipc/` 放具体协议适配器。
- `platform/application/{runtime,state,services}/`：执行协调、状态所有者与业务流程。
- `platform/domain/{types,rules}/`：类型与纯业务规则；跨领域纯辅助函数放 `platform/utils/`。
- `platform/adapters/windows/WindowManager.ts`、`WindowIdentity.ts` 与 `domain/rules/WindowPolicy.ts`：窗口身份、导航和布局。

## 主流程

```text
src/main/platform/index.ts（ESM）
  -> platform/bootstrap/runtime/application.ts -> 校验环境快照、创建对象图 -> application.start()
  -> 环境准备 -> 单实例锁 -> 数据目录锁和格式检查 -> Electron ready
  -> Composition.createServiceBundle()
  -> platform/bootstrap/assembly/ConversationAssembly.ts -> conversationRuntime
  -> src/mods/identityCatalog.ts
  -> src/mods/catalog.ts（main/bundled pack + release）
  -> src/mods/<id>/main/index.ts -> main/contribution.ts（允许显式空贡献）
  -> Host createExecutionRuntime() / composition adapters
  -> Services.warmup()
  -> Services.registerHandlers()
  -> 数据格式确认 -> 窗口事件注册 -> 主窗口加载 -> ready 回执
  -> Services.disposeAsync()
  -> 停止准入与调度 -> 等待执行收尾 -> 持久化 -> 关闭资源与存储
  -> renderer beforeunload -> will-quit 释放数据根锁
```

账户运行期独立于窗口，由 `createAccountRuntime` 持有唯一心跳和账户订阅。注销立即发出所有任务的取消信号，重新登录按当前代次恢复调度；过期通知不能恢复旧执行。退出应用先停止心跳与准入，等待已启动的刷新和任务回收，再关闭本机 Hook 入口。

初始化和退出共享顺序约束：退出先封闭后续预热步骤，等待当前初始化完成后再清理；知识与记忆的并行预热使用逐项收尾。应用 ready、预热完成和窗口激活入口均检查退出状态。预热期间二次启动共同等待启动回执，窗口事件与 IPC 在服务就绪后才开放；主窗口加载成功才返回 ready。

主进程入口与当前会话能力使用静态 ESM 导入；preload 独立保持 Electron sandbox 所需的 CommonJS 格式。新宿主能力按抽象层接入 `src/main/platform/`，目录与包资源边界见 [新主进程根与会话职责](../architecture/main-runtime-isolation.md)。

退出入口共用一次异步关闭回执。资源和日志收尾完成前，每次 `before-quit` 都阻止退出；只有最终内部 `app.quit()` 可以进入窗口关闭与 `will-quit`。单个资源清理失败会保留错误并继续清理后续资源；同步入口也启动
同一流程。执行服务封闭新请求，并等待运行及其生命周期钩子结束，再关闭执行存储。

## 扩展点

- 新增官方业务 runtime/service：放入 `src/mods/<id>/main/**`，从该 Mod 的 `main/index.ts` 暴露窄端口，
  再由 `Composition.createServiceBundle()` 装配。
- 所有官方 Mod 都必须提供 `main/contribution.ts` 与 `main/index.ts`；没有 main 能力时注册空贡献，
  不得缺入口，也不得为内置 Mod 直连一条特殊启动路径。
- 新增纯 Host runtime/service：放入对应 `src/main` 宿主域，并在 Composition 接线。
- 新增官方 Mod IPC adapter：先在该 Mod `main/contribution.ts` 声明，由
  `platform/bootstrap/ipc.ts` 统一物化；只有 Host IPC 才直接留在 Host 配置。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`

更新服务关闭也封闭新工作，并等待已开始的本地 feed 清理；迟到远端目录结果不能重新启动资源。
