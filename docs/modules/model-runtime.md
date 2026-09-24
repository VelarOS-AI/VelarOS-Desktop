# 模型运行时

## 模块范围

`@velaros-ai/model` 源码位于 `../VelarOS-Platform/packages/model`；Desktop 消费其公开入口与构建产物。主进程通过原生 ESM 静态导入，renderer 通过浏览器安全的 `/catalog` 与 `/contracts` 读取目录和类型。

Desktop 模型模块位于 `src/main/platform/model/`，五个文件直接平铺：

- `ModelService.ts`：设置页服务，筛选产品支持的供应商，调用共享目录与凭据探测。
- `ModelIpc.ts`：注册模型列表与凭据验证 IPC。
- `ExecutionChatConfig.ts`：读取本次供应商和模型选择，校验显式模型请求。
- `AuxiliaryModelRuntime.ts`：按产品配置选择辅助模型。
- `DesktopModelRequestPolicies.ts`：辅助请求的产品超时、输出和回退策略。

## 装配与执行

`src/main/platform/bootstrap/application.ts` 创建一份 `createModelRuntimeComposition()`。其供应商集合、注册表、目录缓存、Cloud 绑定和模型解析器注入业务消费者，设置页发现的模型能力也用于聊天配置。

```text
设置页 -> ModelIpc -> ModelService -> ProviderModelCatalogApi
聊天请求 -> ConversationConfiguration -> AgentModelResolverApi
                                      -> createAiSdkModelDriver -> ConversationRuntime
辅助场景 -> createModelRequestClient -> generateText / generateObject / streamText
```

`ConversationConfiguration` 每次发送读取配置快照，将运行取消信号传入解析器；远端目录查询随任务取消而中断。模型驱动的上下文限制取自解析结果。

场景 prompt、输出 schema 和产品策略由对应消费者组织：聊天建议与交接简报在 `AssistanceService`，调度规则在 `ScheduleRuleGenerator`，Git 提交说明在 `ProjectGitMessage`。Model 提供供应商协议、请求传输和能力解析。

## 目录与凭据验证

`ProviderModelCatalogApi` 统一持有动态目录、鉴权作用域缓存和凭据探测。Desktop 只保留产品支持范围与 IPC 投影。

- 设置页强制刷新模型目录，执行解析按同一配置作用域复用缓存。
- 凭据由供应商集合统一解析，包括宿主显式注入的环境值。
- OpenRouter 使用 `/key` 验证凭据；其他供应商使用各自协议的目录端点。
- 缺少必需凭据时返回未配置结果，HTTP 失败归一为短消息，超时覆盖响应正文读取。
- renderer 的验证缓存变更主动通知已打开的模型选择器。

官方供应商标识为 `velaros`，默认模型为 `velaros/auto`，embedding 为 `velaros/embedding`。Cloud 下发的具体模型 ID 作为不透明标识传递。Desktop 与 Cloud 的供应商配置、默认模型和模型请求保持一致。

## 验证锚点

- Platform Model 的测试、验收与模块所有权检查。
- Desktop `bun run typecheck`、模型配置与设置回归、真实会话模型流与取消测试。
- 正式构建、devFast 和实际 Electron 启动验证。

修改供应商、模型配置、目录或运行解析时，同步本文档与配置文档。

辅助任务需要明确配置供应商和模型，未配置时禁用；运行时使用配置中的模型 ID。自动翻译、聊天建议的设置开关与消费入口同步检查配置。
