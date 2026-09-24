# 模型分配配置

模型供应商的凭据通过设置页维护。辅助任务的模型分配在数据目录的 `config/settings.json` 中配置，每次读取配置时生效。

## 辅助任务

`system.auxiliaryModels` 按任务 ID 配置。每项必须明确填写供应商和模型；字段缺省或为空时，该任务禁用。解析失败由当前任务处理。

```jsonc
{
  "system": {
    "auxiliaryModels": {
      "thinkingTranslation": { "provider": "", "model": "", "enabled": false },
      "gitCommitMessage": { "provider": "velaros", "model": "velaros/auto" },
      "subAgentGuidanceRelay": { "provider": "", "model": "" },
      "chatSuggestions": { "provider": "", "model": "", "enabled": false },
      "webAgentDispatch": { "provider": "", "model": "" },
      "editorTabCompletion": { "provider": "", "model": "" }
    }
  }
}
```

供应商凭据从 `system.providerRuntimeConfigs` 读取，官方模型通过当前账号的 Cloud 绑定调用。模型 ID 使用当前供应商目录中的值，Cloud 下发的具体模型 ID 原样传递。

自动翻译和聊天建议还受各自的 `enabled` 开关控制。设置页在未配置模型时关闭并禁用开关，提示配置入口；自动消费点与主进程共同检查是否配置。Git 提交标题未配置时跳过模型生成，网页子任务派发未配置时关闭该能力。

任务类型位于 `packages/ipc/src/desktopConfigContracts.ts`，出厂值位于 `src/shared/constants/config.ts`，归一化位于 `src/main/platform/config/impl/ConfigNormalizer.ts`。运行解析由 `src/main/platform/model/AuxiliaryModelRuntime.ts` 持有。

## 上下文与向量模型

`system.contextSummarizer` 是上下文治理的独立配置。其 `provider: "chat-config"` 表示使用主对话模型；显式指定供应商与模型时优先使用该配置。治理器的 main 档显式使用主模型。

`system.knowledgeEmbedding` 的缺省供应商是 `auto`，按可用服务选择向量模型。官方 embedding 需要 Cloud 账号授权。向量模型不可用时，知识查询使用文字检索。

## 数据位置与读取

生产环境使用 `<userData>/config/settings.json`，开发环境使用配置数据根下的 `config/settings.json`。实际位置由 `src/main/platform/storage/impl/StoragePathService.ts` 解析。

ConfigService 读取时经 ConfigNormalizer 归一化，过滤未知供应商并补全配置形状。DataRootSchemaGuard 控制写盘准入，避免覆盖更高版本的数据格式。
