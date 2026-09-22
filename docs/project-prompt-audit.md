# Desktop 模型请求审计

`check:project-prompts` 是 `check` 和 `release:1.0` 的共同门禁。它检查实际组装结果、随包技能加载、
provider 工具描述与 JSON Schema，以及只读子 Agent 的提示与工具授权。旧工具身份、旧编辑字段指导、
行号混入源码、只读角色获得写工具的反例必须被门禁拒绝。

## 注入链与责任源

| 入口                   | 当前注入源                                                                                 | 验证方式                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| 主 Agent / 子 Agent    | `execution/Runtime.ts` 装配 `PrimaryAgentProfile`、角色引擎和 Agent 内置 PromptRegistry    | 实际 `PromptStateBuilder` → `ContextBuilder`，覆盖普通、plan、goal、plan+goal |
| Desktop 角色与只读边界 | `DesktopAgentRoles.ts`、`DesktopAgentRuntimePolicy.ts`                                     | 检查当前角色文本及只读描述对应的真实工具类别、工具名                          |
| 当前空间               | `DesktopWorkspacePromptContributor.ts` → `DesktopCapabilityScopeDescriptors.ts`            | 验证项目空间合同出现在最终请求                                                |
| 工具发现与调用         | `BuiltinProvider` + Project Mod `manifest.ts` → `ToolRegistry` → `toAiTools`               | 检查 provider alias、完整工具说明与最终 JSON Schema                           |
| 随包技能               | `resources/skills/*.md` → `BundledSkillProvider` → `AgentSkillRepository`                  | 全目录解析；实际读取 proposal，核验当前 file/edit/change 边界                 |
| Mod 技能               | memory / web-search / image-generation / video-generation manifest、ScheduledTasks.skill   | AST 提取全部文字与模板片段核验；具体源码闭集见测试清单                        |
| 环境增量               | ToolContext、workspace filesystem-touches                                                  | AST 文字核验；外部修改提示只要求重读受影响文件                                |
| 外部引擎               | `engineModeInstructions.ts`、`AgentEngineExtensionTools.ts`                                | 模式提示源检查；扩展工具按实际符号查询合同描述                                |
| 摘要与续跑             | ChatAuxiliaryModelTasks、ContextDistillerWiring、SubAgentGuidanceRelayService              | AST 文字核验，保持用户数据与宿主指令来源可分辨                                |
| 定时任务               | AgentTaskRunner、ScheduledTaskLedger、ScheduledTaskLedgerSummarizer、ScheduleRuleGenerator | AST 文字核验，覆盖再次注入的任务账本与生成器                                  |
| Git 辅助模型           | ProjectGitMessage                                                                          | AST 文字核验                                                                  |

Desktop 自有静态注入源闭集登记在
`tests/maintained/src/main/agent/projectPromptAudit.ts` 的 `DesktopPromptSourceFiles`。
随包技能使用全目录枚举；新增宿主注入源需登记并补充对应的组装断言。Agent/Project 包内的通用
提示词由 Platform 自持门禁，Desktop 仍会检查它们经过本产品组装后真正发出的 Project 工具面。

用户提供的提示词、文件技能和第三方 Mod 内容在各自来源边界内流转，不会为通过此门禁而改写。
历史工具卡片的展示名称保留原记录；当前模型工具描述与 schema 只按当前合同生成。
