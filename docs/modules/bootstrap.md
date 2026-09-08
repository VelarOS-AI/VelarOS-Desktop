# 主进程启动与装配

## 模块范围

- 代码目录：`src/main/bootstrap/**`
- 入口：`src/main/index.ts`

## 职责

- 创建主进程长生命周期对象图。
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

- `Bootstrap.ts`：Electron app 启动流程。
- `Composition.ts`：对象图创建入口。
- `Services.ts`：service bundle 生命周期。
- `MainServiceShutdown.ts`：共享关闭回执、依赖顺序和逐资源错误聚合。
- `MainServiceWarmup.ts`：预热步骤的唯一 owner，停止后等待当前步骤并阻止下一步。
- `RuntimeTypes.ts`：runtime/service bundle 类型。
- `IpcAdapters.ts`：IPC adapter 创建和注册顺序。
- `FileLog.ts`：文件日志 transport。

## 主流程

```text
src/main/index.ts
  -> Bootstrap.start()
  -> Composition.createServiceBundle()
  -> src/mods/identityCatalog.ts
  -> src/mods/catalog.ts（main/bundled pack + release）
  -> src/mods/<id>/main/index.ts -> main/contribution.ts（允许显式空贡献）
  -> Host createExecutionRuntime() / composition adapters
  -> Services.warmup()
  -> Services.registerHandlers()
  -> Services.disposeAsync()
  -> 停止准入与调度 -> 等待执行收尾 -> 持久化 -> 关闭资源与存储
  -> renderer beforeunload -> will-quit 释放数据根锁
```

初始化和退出共享顺序约束：退出先封闭后续预热步骤，等待当前初始化完成后再清理；知识与记忆的并行预热使用逐项收尾。应用 ready、预热完成和窗口激活入口均检查退出状态。

退出入口共用一次异步关闭回执。资源和日志收尾完成前，每次 `before-quit` 都阻止退出；只有最终内部 `app.quit()` 可以进入窗口关闭与 `will-quit`。单个资源清理失败会保留错误并继续清理后续资源；同步入口也启动
同一流程。执行服务封闭新请求，并等待运行及其生命周期钩子结束，再关闭执行存储。

## 扩展点

- 新增官方业务 runtime/service：放入 `src/mods/<id>/main/**`，从该 Mod 的 `main/index.ts` 暴露窄端口，
  再由 `Composition.createServiceBundle()` 装配。
- 所有官方 Mod 都必须提供 `main/contribution.ts` 与 `main/index.ts`；没有 main 能力时注册空贡献，
  不得缺入口，也不得为内置 Mod 直连一条特殊启动路径。
- 新增纯 Host runtime/service：放入对应 `src/main` 宿主域，并在 Composition 接线。
- 新增官方 Mod IPC adapter：先在该 Mod `main/contribution.ts` 声明，由
  `IpcAdapters.ts` 统一物化；只有 Host IPC 才直接留在 Host 配置。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`

Sidecar 复用同一执行回执：发送等待标准 accepted，退出先停止 transport 准入，再等待 router 内执行和在途写入、flush 恢复日志，最后断连接和释放数据根锁。更新服务关闭也封闭新工作，并等待已开始的本地 feed 清理；迟到远端目录结果不能重新启动资源。
