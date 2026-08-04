# AI Change Harness

> 本目录定义 AI 修改项目时必须遵循的接管、修改、验证和文档同步流程。
> 它的目标不是增加流程负担，而是在上下文丢失、多人协作、AI 连续修改时保持主线不偏。

## 核心原则

AI 修改本仓库时默认走四步：

1. 定位：先读规则、模块文档和目标文件，不凭文件名猜职责。
2. 约束：先确认改动属于哪个层级，再决定代码应该落在哪里。
3. 执行：保持现有架构方向，优先做局部、可验证的改动。
4. 同步：代码改变了模块职责、行为链、协议或扩展点时，同步更新对应文档。

## 必读顺序

每次接手任务先读：

1. [../readme.md](../readme.md)
2. [../rules.md](../rules.md)
3. 与目标代码匹配的 [../modules/readme.md](../modules/readme.md)
4. 修改 `apps/desktop/src/main/**`、`apps/desktop/src/preload/**`、IPC、shared 协议时读 [../service-rules.md](../service-rules.md)
5. 修改 `apps/desktop/src/renderer/**` 时读 [../renderer-rules.md](../renderer-rules.md)
6. 不清楚主流程时读 [../architecture-map.md](../architecture-map.md)

## 任务分类

| 任务类型                              | 优先阅读                                                    | 文档同步位置                      |
| ------------------------------------- | ----------------------------------------------------------- | --------------------------------- |
| 主进程装配                            | `docs/modules/bootstrap.md`                                 | 同文件、`architecture-map.md`     |
| IPC / preload / shared 协议           | `docs/modules/ipc.md`、`docs/modules/shared-contracts.md`   | 同文件、`service-rules.md`        |
| Agent loop / prompt / tool scheduling | `docs/modules/agent-runtime.md`                             | 同文件、`agent-role-execution.md` |
| 工具新增或工具分类调整                | `docs/modules/tools.md`                                     | 同文件、`architecture-map.md`     |
| execution 生命周期                    | `docs/modules/domain-execution.md`                          | 同文件、`agent-role-execution.md` |
| Project 文件/命令/Git                 | `docs/modules/domain-project.md`、`docs/modules/storage.md` | 同文件                            |
| memory / knowledge                    | `docs/modules/domain-memory.md`                             | 同文件                            |
| system / browser / workbench          | 对应 `docs/modules/*.md`                                    | 对应模块文档                      |
| 渲染层体验                            | `docs/modules/renderer.md`、`renderer-rules.md`             | 同文件、专题文档                  |

## 上下文丢失恢复

如果 AI 接手时上下文不足，不要从最近编辑文件继续猜。按下面顺序恢复：

1. 读 [../readme.md](../readme.md) 找文档分类。
2. 读对应模块文档的 `入口文件`、`主流程`、`禁止事项`。
3. 读 `git status --short`，区分已有改动和本次改动。
4. 读目标文件与其最窄验证入口（check 链检查或 agent-lab 真实任务/单案例；本仓无单测层）。
5. 只在确认边界后修改。

## 本目录文件

- [ai-change-protocol.md](./ai-change-protocol.md)：AI 修改代码的完整协议。
- [documentation-sync.md](./documentation-sync.md)：代码变化后如何判断要更新哪份文档。
- [module-doc-template.md](./module-doc-template.md)：新增模块文档模板。
