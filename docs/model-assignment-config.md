# 模型分配控制面（数据根 config 文件）

本文档记录**模型分配**的收口结果（kernel-contract §13「模型分配控制面收口」的落地）：
辅助模型任务默认全部跟随主模型，客户端设置 UI 不再暴露模型分配，高级修改只走数据根
config 文件。这里给出 config 文件里模型分配相关字段的 schema、改文件即生效的机制，以及
server host 复用同一 config 机制的说明。

> 包位置提醒：`@velaros-ai/core` 住 **VelarOS-Platform 单仓**（`../VelarOS-Platform/packages/core`）；
> 下文 `packages/core/**` 路径指该仓内结构。

## 一句话政策

- **缺省 = follow main**：没有显式配置时，所有辅助模型任务(tab 补全 / web 桥派发 / 上下文
  摘要 / 转交简报 / 下一步建议 / Git 文案 / 子 Agent 指导转发等)一律跟随主聊天模型
  (BYOK provider + 密钥)解析。
- **设置 UI 只留功能启用开关**：Desktop 设置页删除了辅助任务的模型下拉/输入，只保留功能的
  启用开关(见下)。BYOK 主模型选择器保留(product.md 的模型选择权承诺)。
- **高级模型分配走 config 文件**：需要给某个辅助任务单独挂一个更便宜/更快的小模型时，编辑
  数据根 config 文件即可,无需重新构建。
- **已有显式配置零变化**：归一化不清洗既有值——config 文件里已经写死的 provider/model 会被
  原样保留,只有「未提供」才落到 follow main。

## config 文件位置

配置持久化在数据根的 `config/settings.json`(electron-store，name=`settings`)：

- 生产环境:`<userData>/config/settings.json`
- 开发环境:`<cwd>/.velaros/data/config/settings.json`

数据根解析见 `src/main/storage/core/PathService.ts`(`getConfigDir()`);
读写封装见 `src/main/config/Store.ts`。文件顶层形状:

```jsonc
{
  "chat":   { /* 主聊天 provider/model/apiKey/baseURL —— BYOK 主模型,UI 保留 */ },
  "system": { /* 系统配置,含下述模型分配字段 */ }
}
```

schema 权威源:`src/main/config/Schema.ts`(`PersistedSystemConfigSchema`),
归一化(补默认 + 保留显式值 + follow-main 缺省)在 `src/main/config/Normalizer.ts`。
`system` 用 `looseObject`,未知/历史字段留在文件里不报错,使用时由 Normalizer 过滤。

## 模型分配字段 schema

所有字段都可省略;省略即取「缺省 = follow main」。provider 取值语义:

- `"chat-config"` —— 跟随主聊天模型(provider + 密钥 + baseURL 全部复用主配置)。**这是辅助
  任务的缺省语义**,也是省略该字段时归一化后的值。
- 具体 provider id(如 `"openai"` / `"anthropic"` / `"openrouter"` / 插件注入的 `"custom-provider"`)
  —— 用该 provider 单独解析;不可用时运行期自动 fallback 回主聊天模型,不阻断主工作流。

### `system.auxiliaryModels`

按任务 id 索引的后台辅助模型配置。任务 id 见 `AuxiliaryModelTaskId`
(`packages/core/src/types/system.ts`)。默认全部 `provider: "chat-config"`
(`src/shared/constants/config.ts` 的 `createDefaultAuxiliaryModelConfigs`)。

```jsonc
"auxiliaryModels": {
  "thinkingTranslation":   { "provider": "chat-config", "model": "" },
  "gitCommitMessage":      { "provider": "chat-config", "model": "" },
  "subAgentGuidanceRelay": { "provider": "chat-config", "model": "" },
  "sessionHandoffBrief":   { "provider": "chat-config", "model": "" },
  "chatSuggestions":       { "provider": "chat-config", "model": "", "enabled": false },
  "webAgentDispatch":      { "provider": "chat-config", "model": "" },
  "editorTabCompletion":   { "provider": "chat-config", "model": "" }
}
```

- `provider`:见上。省略或 `"chat-config"` → follow main。
- `model`:留空 = 用所选 provider 的默认模型;`provider="chat-config"` 时忽略此字段(直接跟随
  主模型)。指定 provider 时可填一个更快/更便宜的小模型(如 `"gpt-4o-mini"`)。
- `enabled`:可选的任务级功能开关。目前 `chatSuggestions` 用它做「启用下一步建议」，出厂
  关闭;`editorTabCompletion` 的启用状态由工作台偏好 `aiCompletionEnabled` 控制,不在此字段。
- 消费方:`src/main/model/AuxiliaryModelRuntime.ts`——`provider` 缺省或
  `"chat-config"` 时走主聊天模型解析,指定 provider 不可用时回退主模型。

### `system.contextSummarizer`

上下文语义压缩(多级压缩第二级)所用的摘要模型。默认 `provider: "chat-config"`。

```jsonc
"contextSummarizer": { "provider": "chat-config", "model": "" }
```

`"chat-config"` = 复用主对话模型;指定服务商 + 模型可挂一个更便宜的小模型,缺密钥或解析
回退时自动 fallback 回主对话模型。

### `system.knowledgeEmbedding`

知识库检索用的向量(embedding)模型。**注意:embedding 与聊天补全是不同能力,聊天模型不能
产出向量**,因此这里的缺省是 `"auto"`(按当前主模型服务商自动挑一个可用 embedding 模型),
而不是字面「跟随主模型」。

```jsonc
"knowledgeEmbedding": { "provider": "auto", "model": "" }
```

- `provider`:`"auto"`(缺省,自动挑) / `"chat-config"`(归一化等价于 `"auto"`) / 具体 provider id。
- `model`:留空且 `provider="auto"` 时自动选择;指定 provider 时可填具体 embedding 模型 id。
- 选择 Velar 时还必须有 Cloud 下发的逐账号授权；`embedding` 是自动接入的内部能力，不进入任何用户模型选择器。
- 没有可用向量模型时，知识查询跳过语义向量并回退到文字检索；记忆的向量派生索引自动停止工作，但权威记忆层、保存和读取不受影响。

### `system.teamModelMatrix`

子 Agent(团队 worker)按思考档位(`fast`/`balanced`/`deep`)× worker 类型的模型路由。
默认矩阵见 `src/shared/constants/team.ts`(`createDefaultTeamModelMatrix`):`fast`
档全部 `"chat-config"`,`balanced`/`deep` 档部分 worker 用 `"auto"`(由派发器按能力自动选)。
这是子 Agent 的路由语义,不属于「辅助任务 follow main」范畴,默认值维持不动。

```jsonc
"teamModelMatrix": {
  "fast":     { "planner": { "provider": "chat-config" }, /* … */ },
  "balanced": { "planner": { "provider": "auto" },        /* … */ },
  "deep":     { "planner": { "provider": "auto" },        /* … */ }
}
```

每个 worker 项:`{ provider, model?, allowedModels? }`。`provider="auto"` 时 `model` 恒为空。

## 改文件即生效

- config 在**每次读取时**从磁盘重新加载并归一化:`ConfigService`
  (`src/main/config/Service.ts`)的 `systemConfig`/`chatConfig` getter 每次都走
  `ConfigStore.store`,底层 electron-store/conf 的 `store` getter 每次都读盘(`fs.readFileSync`)。
  因此手工编辑 `settings.json` 后,**下一次配置读取**(下一轮 agent 运行 / 下一次取配置)即生效,
  无需重新构建;重启也生效。
- 读取时会做归一化:补默认值、过滤未知 provider、缺省字段落到 follow main。**显式写死的值被
  原样保留**(见 Normalizer 的 `normalizeAuxiliaryModelConfigs`/`normalizeContextSummarizerConfig`
  等),满足「已有配置零变化」约束。
- 手工写坏文件时的兜底:`ConfigStore` 会把损坏的 `settings.json` 备份成
  `settings.bak.<ts>.json` 并写回默认配置,保证应用能继续启动。

### 与 DataRootSchemaGuard 的关系

`ConfigStore.writeStore` 受 `dataRootSchemaGuard.isWritable()` 版本门控:当数据根属于更高
版本时,任何写盘(包括 `get store` 触发的归一化隐性写回)都会被跳过,以免打碎新格式。这不影响
手工编辑的读取——**门控只拦「写回」,不拦「读取 + 归一化」**:即使写门关闭,你手工写进
`settings.json` 的模型分配仍会被读到并归一化后使用,只是应用不会把归一化后的结果回写覆盖你的
文件。本次收口没有新增任何绕过该门的写路径。

## 设置 UI 保留了什么

模型分配收口后,Desktop 设置页(「模型」标签)只剩:

- **BYOK 主模型选择器**(`ModelProviderConfigCard`)——provider / 密钥 / baseURL / 主模型,保留。
- **实时语音**(`RealtimeAudioSettingsCard`)——独立的语音能力(velar/openai/google),有自己的
  provider 选择,不属于「跟随主模型的文本辅助任务」,保留。
- **辅助模型功能开关**(`AuxiliaryModelSettingsCard`)——只剩功能启用开关:自动翻译思考
  (`autoTranslateThinking`)、启用下一步建议(`chatSuggestions.enabled`)。二者均出厂关闭。不再有
  任何辅助任务的 provider 下拉或 model 输入。

工作台设置(`WorkbenchSettingsDialog` 的「编辑器」区)只保留 **AI Tab 补全启用开关**
(`aiCompletionEnabled`),删除了补全的 provider/model 选择器;补全模型跟随主模型(或经 config
文件里的 `auxiliaryModels.editorTabCompletion` 指定)。

已删除的模型分配 UI 组件/hook(收口时一并清除死代码):`EmbeddingModelSettingsCard`、
`ContextSummarizerModelSettingsCard`、`TeamModelConfigImportCard`、`TeamModelMatrixCard` 及
对应的 `useEmbeddingModelSettings` / `useContextSummarizerModelSettings` /
`useTeamModelConfigImportSettings` / `useTeamModelMatrixSettings`。底层 config 字段与写 API
(`setKnowledgeEmbeddingConfig` 等)保留,供 config 文件路径与未来程序化配置使用。

## server host 同一机制

server host(无界面部署)复用**同一 config 机制**:模型分配写在同一份 config 文件(或等价的
环境变量注入)里,服务器部署方在这一层做模型分配——不需要、也没有客户端设置 UI。控制面简化
是产品承诺:设置页面积只准降不准升,模型分配的权威源统一收敛到 config 文件 / env。
