# Feature 能力系统

Feature 是 Desktop 的安装与能力管理单元。用户在「设置 → 能力」查看用途、导入、安装、启停、更新或卸载。普通工作台在聊天输入区手动选择能力；人才和团队的人员会话使用创建时保存的默认能力配置，两种来源分别解析。

Feature 内部分开保存产品说明、操作知识和实现：

| 内容 | 职责 |
| --- | --- |
| `feature.json` | 稳定身份、展示说明、版本、调用策略与贡献声明 |
| Skill Markdown | 按需读取的工具技术说明与参考资料 |
| 工具模块 | TypeScript 声明合同与实际 JavaScript 实现 |
| 标准 npm 包与资源 | 实现依赖、模板、图片及运行资源 |

一个 Feature 可以只有 Markdown，也可以同时提供多个工具与依赖。入口说明可以索引多个内部 Skill 文档，组合操作知识而不增加独立安装状态。内部资源随同一安装代次更新，没有独立的插件管理页或 Skill 安装入口。npm 依赖沿用标准 API、README 与类型声明。

## 安装、启用与运行引用

- **安装**：静态转换并准备依赖，核验文件与合同后原子发布。失败或取消不替换已有版本。
- **启用**：能力可以进入当前产品目录。停用立即使后续能力调用失效。
- **工作台手选**：普通工作台的草稿、队列和发送请求保存 `{id, generation, grants}` 快照；目录更新不替换已选代次或扩大已有授权，重新选择时才取得当前版本。
- **人员默认引用**：`Person.configuration.capabilities` 保存 Feature id。`WorkspaceSession` 解析已安装且启用的版本，取得内部 `{id, generation, grants}` 快照并列出技术说明入口，不再把 Feature 的展示 `prompt` 自动当作交付要求。职业方法来自人员配置，项目协作规范来自 Team，当前目标来自任务。

允许自动调用的已启用能力遵循 `implicit` 策略进入发现目录；`implicit: false` 的能力需由工作台手选或人员默认引用明确纳入。Person 保存引用而不复制能力代码或安装状态，模板更新不修改已有 Person。默认引用缺失或停用时，装配明确失败；具体 Skill 正文与专项依赖仍按需加载。

每个程序使用启动时固定的 npm 环境，新加载的依赖从后续程序执行生效。主进程为普通工作台校验手选快照，为人员会话解析固定人员配置，并拒绝人员请求混入手选能力。停用再启用产生新的授权身份，已有运行不会因此自动恢复旧权限，后续装配仍需通过版本与绑定校验。

基础 npm 仅保留 `execa`、`@vscode/ripgrep`、`globby` 和 `diff`。文件、目录与 JSON 处理使用 Node 标准库。其余非必要预装库已从基础清单和 Script 直接依赖中移除，不为它们新增 Feature；实际需要的工作区或模块自行声明依赖。宿主内部的 YAML 解析、参数校验和 Office ZIP 处理依赖由所属模块保留，不因此向模型任务公开。

`JsTs` 按需提供 `typescript`、`ts-morph`、`prettier`、`jsonc-parser`、`@ast-grep/napi` 和 `@playwright/test`。基础任务环境不公开 TypeScript 编译器和 ts-morph；人员默认引用 JsTs 或模型调用 `load` 后，相关 npm 包从下一次程序执行起可导入。工作区自身已有依赖继续按 Node 规则优先解析。Platform 内部用于编译工具合同的 TypeScript 依赖独立保留，不列入模型的基础包目录。

## 原生目录

最小目录：

```text
report-style/
├── feature.json
└── SKILL.md
```

`feature.json`：

```json
{
  "schemaVersion": 1,
  "id": "report-style",
  "name": "结构化汇报",
  "description": "将本次工作整理为结论、依据和后续事项。",
  "version": "1.0.0",
  "prompt": "最终汇总前加载本能力的操作说明，按其中的结构交付结果。",
  "instructions": "SKILL.md",
  "implicit": true
}
```

`SKILL.md` 写操作知识，可以引用包内的 `references/`、`assets/`、`scripts/`。原生清单已声明说明入口时，Markdown 不要求 frontmatter。

身份使用 npm 兼容的包名，最多 214 字符。`name` 是展示名称。版本采用语义版本；存在 `package.json` 时，运行包名称必须与 `id` 一致。包内路径使用相对路径，不能越界。元数据和单份说明按 1MB 上限读取。

导入器在私有暂存副本中生成内部环境适配清单，来源目录保持原样。纯文本包无需手写 npm 清单；只有入口要求的能力可以由导入器生成说明入口。

## 代码、npm 和宿主 SDK

原生能力的代码声明与 Skill 正文分开：

```json
{
  "schemaVersion": 1,
  "id": "diagram-tools",
  "name": "流程图",
  "description": "将流程图文本转换为界面图示。",
  "version": "1.0.0",
  "instructions": "SKILL.md",
  "runtime": {
    "modules": [
      {
        "module": "feature:diagram-tools",
        "entry": "provider.mjs",
        "contract": "provider.d.ts"
      }
    ],
    "sdkCapabilities": ["velaros:widget"]
  }
}
```

需要 npm 时使用标准 `package.json` 的 `dependencies`。`runtime.packages` 指定向模型环境公开的裸包名，未公开的依赖留给实现内部使用。声明的包必须是运行包本身或直接依赖。

`runtime.modules` 声明工具，`runtime.hostCapabilities` 请求由宿主绑定给模型的模块，`runtime.sdkCapabilities` 请求允许扩展代码调用的宿主 SDK。声明需求不等于已有资源或授权。

`provider.d.ts` 必须自包含，使用具名函数导出，接受零个或一个 JSON 参数，返回 JSON 或 Promise。每个操作声明效果，写操作限定在 execute 中：

```ts
/** 根据真实来源显示图示。
 * @OperationEffect write
 * @OperationModes execute
 */
export function show(input: { title: string; code: string }): Promise<null>;
```

实现可以接受第二个宿主上下文参数：

```js
export async function show(input, context) {
  await context.host.invoke({
    module: 'velaros:widget',
    operation: 'show',
    input: { title: input.title, code: input.code }
  })
  return null
}
```

实现也可以在受控 Node 中导入 `velaros:host` 的 `invoke`。该 SDK 只允许当前 Feature 在 `sdkCapabilities` 中声明且获得授权的模块。派生调用保留父会话、执行身份、模式和取消信号，重新经过 Kernel、宿主确认策略与效果回执。只读工具不能经 SDK 派发写操作；调用途中仍会重新核对当前安装和启用代次。

代码在独立 Node 进程中执行，安装包源码不在 Electron 主进程求值。普通 Node、npm 的文件、网络和子进程仍遵循当前本机执行权限；SDK 授权控制能力桥，不构成文件系统沙箱。

## Markdown 与 Codex 导入

能力页只提供「导入文件」入口，点击直接打开文件选择框，接受 `.md`、`.zip` 和 `.skill`，选择后直接安装。ZIP 和 ZIP 封装的 `.skill` 可以在根目录放置 Feature/Codex Skill，也可以包含一个外层文件夹；多个独立能力应分别打包。底层 API 继续接受目录路径。设置页默认允许运行依赖安装脚本，不再要求额外勾选；底层 API 的 `allowDependencyScripts` 参数仍可由调用方显式控制。

| 来源 | 转换行为 |
| --- | --- |
| 单个 `.md` | 从文件名和正文提取展示信息，生成轻量能力；文件内容原样保留 |
| `.zip`、ZIP 封装的 `.skill` | 流式解包后识别同一份原生或 Codex 格式，保留说明、元数据与相对资源 |
| 标准 `SKILL.md` 目录 | 识别 `name`、`description`，保留目录与相对资源 |
| Codex Skill | 同时读取 `agents/openai.yaml`，映射已支持元数据 |
| `agentSkill` 运行包 | 显式导入时保留 npm、工具合同与代码，包装为统一能力 |

Codex 字段映射：

| Codex 字段 | Feature 行为 |
| --- | --- |
| `SKILL.md` 的 `name`、`description` | 身份、简介的基础来源 |
| `interface.display_name` | 展示名称 |
| `interface.short_description` | 展示简介 |
| `interface.default_prompt` | 人员默认引用该能力时附加的任务要求 |
| `policy.allow_implicit_invocation` | 是否允许未被人员默认引用时自动发现、加载 |
| `dependencies.tools` | 保留为工具依赖，并显示需要配置的说明 |

导入时保留源 YAML、未映射字段、说明正文、脚本和资源。格式转换不执行来源脚本，不根据文本推导额外权限，不自动连接工具依赖；依赖安装脚本由安装选项控制。

没有 npm 清单的导入项使用 `0.0.0`，实际文件版本由不可变安装代次标识。共同 Markdown 格式可以加载，来源里提到的外部工具、解释器或服务仍需当前环境实际提供。导入成功不代表脚本行为已经经过运行验证。独立导入一个文件时，只包含该文件；带相对资源的 Skill 应选择整个目录。

Codex 官方格式是含 `SKILL.md` 的目录，不要求 `.skill` 扩展名；本产品额外兼容以 `.skill` 命名的 ZIP 容器。解包拒绝越界路径、链接、重复文件和超量资源。Codex 规范参考：[官方 Skill 文档](https://learn.chatgpt.com/docs/build-skills)。

## 模型入口

模型统一使用 `velaros:features`：

```js
import { guide, list, load, validate, install, remove } from 'velaros:features'

console.log(await list())
console.log(await load({ id: 'visualization' }))
console.log(await guide())
console.log(await validate({ path: './my-feature' }))
// 管理写入由宿主按当前确认策略处理。
console.log(await install({ path: './my-feature' }))
```

`load` 返回能力信息、资源目录与 Skill 正文。目录中的说明属于任务材料，不能扩大宿主授权。安装、升级的新代次从下一轮进入发现目录。

Platform 的公开 `@velaros-ai/capabilities/skills` 入口承担底层 npm 环境、合同编译与租约适配，产品不再暴露一套独立的 Skill 安装入口。产品能力管理由 `FeatureService` 统一持有。

## 内置可视化

`Widget` 是官方可视化能力，稳定身份为 `visualization`。内置能力的展示标题统一使用英文 PascalCase。作为人员默认引用时，要求模型在最终汇总前加载说明，依据真实结果生成流程图、比较图、数据图或交互小部件。设置卡片只展示名称、版本与简介，任务要求保留在模型提示中。

`feature:visualization.showMermaid({title, source})` 将文本包装为小部件，通过宿主 SDK 调用现有 widget。Mermaid 渲染器固定为 12.3.0，从 jsDelivr 加载，需要网络；失败时显示来源文本。自包含 SVG/HTML 可以沿用 `velaros:widget.show`。

展示回执只证明内容已交给界面。实际图形和交互需要通过浏览器或截图核对，不能将程序成功退出当作视觉验收。widget 的沙箱与持久化见 [HTML 工件](html-artifacts.md)。

## 存储与生命周期

- `skills/` 保留为既有不可变运行包、安装索引、npm 缓存、依赖环境和租约的内部目录；继续复用原子安装与回收机制。
- `features/state.json` 只保存启停和授权代次，不复制安装版本索引；`features/staging/` 保存导入暂存副本。
- 分发端仍消费现有 MarkItDown 清单和完整归档，作为发行来源适配；新安装只发布到统一能力库。
- 人员快照只保存默认 Feature id；实际 generation、grants 和依赖环境由主进程按本次装配解析。草稿和队列不持有另一套能力选择状态。

升级、卸载或停用立即阻止旧能力桥的后续调用；已执行和后台任务使用的文件由环境租约保护。后台任务的退出与清理尚未确认时保留租约，确认释放后再回收未使用的运行资源。

## 开发与验证

主要接缝是 `FeatureImport`、`FeatureStore`、`FeatureService`、`FeatureIpc` 和 `WorkspaceSession`。领域能力经 `@velaros-ai/capabilities/features` 等公开入口显式装配；基础 Runtime 经 `@velaros-ai/velaros` 公开入口消费。共享 UI 不解析人员默认引用，也不持有产品能力选择或 IPC 状态。

相关行为测试位于 `tests/` 对应模块，涉及导入、路径边界、安装失败与取消、授权代次和租约回收。人员默认引用、按需加载、宿主 SDK 与实际 widget 展示需按各自边界验证，不能以程序退出代替视觉检查。

验证范围与命令遵循 [开发约定](development.md)，真实运行使用隔离数据根下的 `dev:smoke`、CDP 或 velar-hooks。

依赖版本、来源提交和归档摘要以 `resources/runtime-snapshot.json` 为准。只经公开包入口消费固定依赖；依赖发布与 Desktop 快照更新遵循 [发布流程](release.md)，不将本机路径写入生产依赖。
