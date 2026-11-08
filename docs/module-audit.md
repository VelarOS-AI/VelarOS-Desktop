# 按模块顺序排查

本表记录 Desktop 与 Platform 的逐模块排查游标。此前的主题清理见 [清理记录](cleanup-audit.md)，不据此把整块模块标为完成。UI 在发现所属问题时回原仓修复。

按下面顺序推进；每个模块核对全部手写源码、入口与真实调用方、状态和资源所有权、错误处理及相关测试。生成物追溯生成器，第三方、vendor 和构建产物不手改。跨模块调用方随根因一起修正，不因此提前标记调用方模块完成。每批通过验证后单独提交。

排查同时重构：按职责组织代码，合并重复规则与状态，删除无意义的转发、旧兼容和不可达分支。发现版本迭代产生的逻辑冲突时，向用户说明触发条件、行为与影响；当前合同能确定的直接修，涉及产品取舍的单独反馈。

## Desktop

| 顺序 | 模块范围 | 状态与结论 |
| --- | --- | --- |
| D01 | `src/shared` 根文件、`constants`，除 `toolRendering.ts` | 完成：移除供应商替代、重复默认配置、旧聊天凭据回读与无引用全局类型；修正 IPv6 本机地址与配置加载竞态。保留搜索摘要的 Unicode 边界、IPC 错误描述校验及当前市场路由 |
| D02 | `src/shared/browser`、`capabilities` | 完成：直接使用 Platform 视口合同，删除宽度猜测与旧空间迁移；身份登记、校验和注销共用同一注册表；删除描述查询转发 |
| D03 | `src/shared/conversation`、`constants/toolRendering.ts` | 完成：删除退役命令读取与旧字段补全；共享合同持有校验；稳定身份必填；通知按内容、Agent、消息落位拆分；子任务 UI 单向投影修复资料标题丢失 |
| D04 | `packages/ipc/src` 根文件与 `desktopContracts` | 完成：项目根与出口精简；删除旧 Cloud 单值补全、重复展示合同与无用功能标记；权限查询使用快照决策；App 数据归所属合同；页面与观察窗共用地址；消息时间戳保证 JSON 往返稳定 |
| D05 | `packages/ipc/src/protocol` | 完成：协议流改为纯函数，终态与接收游标归一；修复后台写盘失败通知被吞掉；消息合同按职责独立，删除旧分类推断、退役通知分类与无人读取的请求元数据，边界拒绝矛盾的角色和分类 |
| D06 | `src/main/domain/types`、`rules`，按文件名排序 | 进行中：首批完成状态校验与诊断修复；第二批完成明确成员选择、注册表读写顺序、索引维护和运行观察；请求凭据回退、重复配置规则及 ZIP 限额顺序继续处理 |
| D07 | `src/main/utils` | 待查 |
| D08 | `src/main/infrastructure/storage` | 待查；启动预读的猜测回退与注册表读取先于已准入写入的问题随 D06 修复，存储模块仍需完整排查 |
| D09 | `src/main/infrastructure/conversation` | 待查 |
| D10 | `src/main/infrastructure` 其余文件、`native`、`process` | 待查 |
| D11 | `src/main/application/state` | 待查 |
| D12 | `src/main/application/runtime` | 待查 |
| D13 | `src/main/application/services`，按文件名排序 | 待查；核对 CloudAccountService 的功能回调端口，生产装配只提供空函数 |
| D14 | `src/main/adapters/ipc` | 待查 |
| D15 | `src/main/adapters/hooks`、`windows` | 待查 |
| D16 | `src/main/bootstrap`、`src/main/index.ts`、`src/preload` | 待查 |
| D17 | `src/renderer/src/hooks/chat/state` | 待查；核对子任务旧 DAG 与工作区目标等字段是否仍有当前生产者，以及持久消息块的完整形状校验 |
| D18 | `src/renderer/src/hooks/chat` 其余子模块，按目录名排序 | 待查 |
| D19 | `src/renderer/src/hooks` 其余子模块，按目录名排序 | 待查；核对系统配置加载失败时的用户可见状态、初始化前写入与跨配置广播顺序 |
| D20 | `src/renderer/src/runtime`、`contexts` | 待查；账户旧单值与重复数据合同已随 D04 收敛，订阅、异步状态与其他模块仍需完整排查；同时核对 UI 合同中无人使用的 systemNoticeKind 和通用消息分类缺省策略 |
| D21 | `src/renderer/src/features`，按目录名排序 | 待查；核对控制台提交在 IPC 成功前清空输入导致失败丢草稿 |
| D22 | `src/renderer/src/components`，按目录名排序 | 待查 |
| D23 | `src/renderer/src/pages`、渲染入口及路由 | 待查 |
| D24 | `src/renderer/src/utils`、`i18n`、`styles` | 待查 |
| D25 | `packages/arch-guard-velaros`、`eslint`、`tsconfig` | 待查；验证阻塞先处理：减少分区重复初始化；D06 校验声明被误判为业务装配时，按 Zod 实际导入绑定识别对象形状，普通业务对象继续拦截；检查范围与资源预算保持不变 |
| D26 | `scripts`，按目录名排序 | 待查 |
| D27 | 根配置、`resources`、`patches`、CI 与开发钩子 | 待查 |
| D28 | `tests`、`docs` 的剩余孤立内容及覆盖核对 | 待查；被测模块的测试、文档随各模块同步核对 |

## Platform

依次检查基础包，再检查能力单元和装配。每行内部按所有权登记的层次推进。

| 顺序 | 模块范围 | 状态与结论 |
| --- | --- | --- |
| P01 | `packages/core` | 待查 |
| P02 | `packages/kernel` | 待查 |
| P03 | `packages/context` | 待查 |
| P04 | `packages/model` | 待查 |
| P05 | `packages/script` | 待查 |
| P06 | `packages/agent` | 待查 |
| P07 | `packages/velaros/execution`、`sandbox` | 待查 |
| P08 | `packages/velaros/project` | 待查 |
| P09 | `packages/velaros/browser`、`web` | 待查；核对 viewport 回执中为旧实现保留的可选字段 |
| P10 | `packages/velaros/computer`、`images`、`office` | 待查 |
| P11 | `packages/velaros/memory`、`sessions` | 待查；核对任务归档整理记忆时同伴输入与用户原话的来源区分，Desktop 旧注释引用的记忆证据桥已不存在，不据注释假定实现 |
| P12 | `packages/velaros/skills`、`features`、`packages/skill-jsts` | 待查 |
| P13 | `packages/velaros/act/bridge`、`system`、`search`、`agents`、`runtime` | 待查 |
| P14 | `packages/velaros` 剩余入口与装配、`packages/agent-lab` | 待查 |
| P15 | `scripts`、根配置、测试与文档的剩余内容 | 待查 |

## 当前游标

D06。尚未完成全部仓库排查。

D01 已通过格式、完整源码门（196 秒）、四个顺序类型分区和 262 个回归文件；隔离 Electron/CDP 验证目录未就绪时不读聊天配置，就绪后保留动态供应商与模型，读取一次、无配置回写。检查器验证阻塞单独提交，资源预算与检查范围保持不变。

D02 已通过格式、完整源码门（177 秒）、四个顺序类型分区和 263 个回归文件。两条新回归先复现旧空间改写与视口模式错误，再验证修复；隔离 Electron/CDP 冒烟通过并确认数据代际 2，临时数据已清理。初次 lint 的冷启动超时未放宽限制，逐文件跟踪与原预算复核后完整入口通过。

D03 已通过格式、完整源码门（179 秒）、四个顺序类型分区和 267 个回归文件（215 秒）。回归先复现判别字段误接纳数组、子任务资料卡标题丢失，再验证修复；隔离 Electron/CDP 冒烟与数据代际 2 检查通过。17 段消息落位与内容归约算法移动前后 token 一致；类型与运行夹具均使用当前合同。

D04 首批已通过格式、完整源码门（176 秒）、四个顺序类型分区和 268 个回归文件（207 秒）；新增 4 项恢复行为回归覆盖当前选择优先、只登记缺少的根、未绑定时选择根及冷启动恢复。隔离 Electron/CDP 冒烟与数据代际 2 检查通过。UI 同步合同已提交并以安全归档联调，构建、类型、lint、453 项回归、所有权、包出口、图鉴与归档门禁通过；未发布新依赖版本。

D04 第二批已通过格式、完整源码门（183 秒）、四个顺序类型分区和 269 个回归文件（198 秒）；隔离 Electron/CDP 冒烟与数据代际 2 检查通过。3 项回归先复现旧单值补回模型、会员身份覆盖签名快照的功能开关，以及非有限时间戳导致 JSON 往返消息集变化，再验证修复；5 个 App 声明移动前后 token 一致。

D05 流协议首批已通过格式、完整源码门（173 秒）、四个顺序类型分区和 269 个回归文件（191 秒）；隔离 Electron/CDP 冒烟与数据代际 2 检查通过。前后台组合回归先复现后台写盘失败通知被吞掉，再验证两条路径均保留正文、结束运行且不确认不存在的日志。类型完整约束的状态样本覆盖全部协议分支及物化顺序。

D05 消息语义第二批已通过格式、完整源码门（188 秒）、四个顺序类型分区和 270 个回归文件（188 秒）；隔离 Electron/CDP 冒烟与数据代际 2 检查通过。3 项边界回归覆盖当前语义原样往返、缺失分类不再推断及矛盾角色拒绝；用户消息创建夹具已改用当前合同。首次全量检查另有一项未改动的关闭集成场景触及原有 5 秒期限，原样聚焦复核 12 项及最终全量复核均通过，未更改超时或跳过测试。

D06 首批已通过格式、完整源码门（181 秒）、四个顺序类型分区和 272 个回归文件（206 秒）；隔离 Electron/CDP 冒烟与数据代际 2 检查通过。恢复状态的 7 种缺失或错型载荷、脱敏后的 URL 结构与计数、当前 Hook 状态摘要均有行为回归。检查器按真实 Zod 导入绑定区分校验声明，6 项回归同时保留普通业务对象的检查。

D06 第二批完成后一并通过格式、完整源码门（178 秒）、四个顺序类型分区和 272 个回归文件（215 秒）；隔离 Electron/CDP 冒烟与数据代际 2 检查通过。回归覆盖明确成员选择与列表一致、无选择拒绝、保存与删除并发、索引未命中不重扫、注册表读取等待已准入写入、启动不猜其他成员，以及非对象 JSON 不冒充已存在会话。运行观察删除未装配分支和恒为零的后台任务字段。

后续按一批相关变更完成后统一验证，不随每个小改动重复运行测试。Hooks 的组级操作已明确以当前选中的成员为目标，列表与操作必须共用选择规则；成员 ID 精确寻址。
