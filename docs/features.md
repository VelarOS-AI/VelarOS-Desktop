# Feature 能力系统

## Lite 与 Pro

产品名为 **VelarOS**。下载页的 `Lite` 和 `Pro` 选择首装内容，两个安装包使用相同的应用身份、项目存储和 Feature 宿主。

| 能力 | Lite 新装 | Pro 新装 |
| --- | --- | --- |
| 聊天、项目、Node/npm、更新器和功能中心 | 随包可用 | 随包可用 |
| 定时任务、人才库、长期记忆 | 设置中的内置开关，离线即可开启 | 初始开启 |
| gh、lark-cli、gws | 内置说明和上游下载入口，先检查本机 | 同 Lite |
| Bash、Python、rg | 执行环境按需准备，本机已有则复用 | 同 Lite |
| MarkItDown | 按需下载，使用插件私有运行时 | 同 Lite |
| Office、电脑控制、浏览器自动化 | 从功能中心安装，也可在对话中批准安装 | 安装介质预置同一批归档，首窗出现后从本地准备 |
| MCP 服务 | 手动开启并授权应用 | 手动开启并授权应用 |

停用能力时，侧栏、聊天顶栏、人员绑定和输入框菜单中对应的入口会消失。已打开的人员或定时任务页面会返回聊天。原有绑定和人员配置保留，重新启用后恢复显示。可在功能中心重新启用。

功能中心打开时后台查询当前系统、架构及桌面版本可用的发行目录。正在下载的卡片显示已收到的字节、总大小和百分比，校验与安装各有独立状态。下载时可在卡片上暂停或继续，暂停期间保留已接收的内容，不计入安装超时。重新打开功能中心可继续或取消当前下载。退出应用后取消未完成的下载。本机介质从校验开始。主动卸载的预置项在下次启动后仍由用户决定是否重装。

Node/npm 种子独立于 Feature 存放。更新器选择核心包时会核对需要的种子与本机缓存，版本或内容变化时准备相应种子。Python 由本机环境维护，Office 独立升级。Office 1.2 的归档同时交付 `resources/office/preview/` 下的浏览器预览器与 `resources/office/runtime/launch.mjs` 子进程入口。构包从锁定的 Platform Office 实现编译 Word、Excel、PowerPoint、PDF 引擎；宿主在操作调用时核对权限和安装代次，借用图片能力已有的 canvas 原生库。MarkItDown 可独立安装。

## 开发者接入

Lite 和 Pro 自带「Feature 开发」Skill，包含 v2 合同速查、可运行的文本选区示例和验收步骤。其他支持 `SKILL.md` 的 Agent 可从官网的 Feature 开发文档下载 ZIP，将其中的 `velaros-feature-development` 目录解压到该 Agent 的技能目录。两份指南源自同一[内置目录](../resources/skills/velaros-feature-development/SKILL.md)。执行 `bun scripts/build/packageFeatureDevelopmentSkill.mjs` 生成便携包，也可以给脚本传入目标 ZIP 路径。

`feature.json` v2 可声明 `hostApi`、`featureDependencies`、`runtime.modules` 和 `contributes`。`pages` 支持 `sidebar` 和 `settings`，`actions` 支持 `text-selection` 和 `chat`。每个入口以 Feature ID、贡献类型和局部 ID 登记。依赖校验使用版本范围。同一位置的多个入口按稳定标识排序。停用、换代或卸载时，宿主重新检查可见性、调用和正在读取的视图。

页面从包内的 HTML 与相邻静态资源加载。外部作者页面在独立 `sandbox` 中运行。操作由宿主按声明读取受控输入，检查当前代次及授权后交给隔离的执行环境。侧栏和设置页的视图由宿主挂载，作者可以通过 `contributes.api` 显式发布本包的纯操作。参见下文的调用与授权约定。开发者可按[清单与文本操作示例](design/feature-developer-api.md#一个可执行功能怎样进入-ui)创建本地包。权威合同来自 Platform `@velaros-ai/velaros/features`，Desktop 用发行快照作同一份校验。

作者包可以从本机 ZIP 导入，也可以使用经过审核的 Cloud 发布渠道。在发行目录 `authorFeatures` 中，受控发布使用 `@publisher/name` 标识，包根包含 `feature.json`。安装时核对平台、版本、归档字节与清单身份。本机导入的同名包和受控发行包分别持有来源，不能互相覆盖。Cloud 的候选导入、发布和撤下沿用发行后台。

外部客户端可通过 [MCP 服务](public-api.md) 发现并调用获准的工具。在「设置 → 插件」开启服务后，为每个应用分别签发令牌、选择操作和资源。开发和安装本地 Feature 无需开启该服务。

### 名称和说明

构建内置和官方发行的 Feature 时检查中英文名称和用途。安装和读取时允许单语或未标注语言的包，缺少译文不阻断安装。`name`、`description` 是原文，`defaultLocale` 标注其语言，`translations` 按 BCP 47 语言标签给出成对的 `name` 和 `description`。每种语言都应写完整。品牌名可以相同。第三方作者可以只填一对原文，也可以随包和发行目录一起提供译文。界面优先选择匹配的语言标签，再查同语种，最后回到原文。

```json
{
  "name": "定时任务",
  "description": "管理计划与运行历史，按时执行任务。",
  "defaultLocale": "zh-CN",
  "translations": {
    "en-US": { "name": "Scheduled tasks", "description": "Schedule tasks and review their run history." }
  }
}
```

### Agent 发现和申请能力

遇到工具缺失时，Agent 可调用 `velaros:feature-center.search({query})` 按任务搜索，也可用空查询浏览。目录返回稳定 ID、版本、名称、用途和本轮状态。`available` 表示可以安装，`disabled` 表示已停用，`enabled` 表示本机已启用但本轮还需调用 `request` 接纳该代次。仅 `ready` 可以直接使用。`next-run` 表示需要新的主任务，例如启用人员或记忆时，本轮已固定了访问范围。查询只读取目录元数据。远端目录暂不可达时，结果标记 `cached`。

对 `available` 或 `disabled` 的匹配项，Agent 调用 `request({id, reason})`。标准模式显示一次审批卡，完全访问自动处理。需要安装时会列出发行来源、版本与归档大小，需要启用时会列出本机能力。确认后沿用功能中心的进度、校验和启停路径。拒绝或取消等待会结束这次请求，发行内容变化需要重新审批。用户批准的是这项能力在本机的安装或启用。操作本身的系统权限、项目范围及写入确认照常核验。

浏览器和电脑控制由宿主预注册操作合同，调用时核对当前会话接纳的代次、授权和资源。浏览器在审批后绑定当前会话端口，外部页面随执行上下文关闭。停用或替换会撤回原代次。

`scheduled-tasks` 同时提供定时任务页面和 Agent 操作包。Agent 可以列出当前会话绑定项目的任务、创建草稿和暂停指定任务。创建与暂停分别确认目标和内容。试跑和调度在提交前检查项目目录并绑定到独立运行会话，目录不可用时停止。受管执行目录与最近项目列表保持不变。启用该 Feature 后才提供对应操作，停用时收回。会话侧接口见 [Skill 说明](../resources/skills/scheduled-tasks/SKILL.md)。

### 向外部应用发布操作

已审核分发的作者包可以在 `contributes.api` 中列出本包的纯操作。设置中的应用授权精确到 Feature、版本、安装代次及操作。客户端通过 `velaros_capabilities` 获取已授权的操作 ID，再使用 `velaros_invoke_feature` 传入 `id` 与 `input`。宿主核对声明、授权、输入和输出，在隔离的浏览器 Worker 中执行模块。启停与撤销即时生效，重装或换代后由用户重新授权。参见 [作者清单示例](design/feature-developer-api.md)。

## 功能中心

Feature 是 Desktop 的安装与能力管理单元。用户在「设置 → 插件」查看用途、导入、安装、更新或卸载。卸载会从所有已绑定成员的默认能力、会话草稿与排队消息的手选能力中移除该项，包括后台和已归档会话。聊天记录、草稿正文、附件和队列顺序保持不变。升级保留默认引用，重新安装不会自动恢复已移除的绑定。点击能力卡片打开详情，查看版本、安装状态、建议任务、所需工具及当前安装版本的完整 Markdown 说明。查看说明持有该版本的只读租约，不激活会话能力；未安装项在安装后提供完整说明。执行时按能力标识去重，模型先看到摘要，按需读取正文。默认引用不限制模型发现和按需加载其他已安装能力。

能力页按名称、用途、来源、标识或版本搜索。筛选栏显示匹配数量。「待处理」汇总需要配置或可更新的条目，与安装状态可能重叠。卡片上的安装、更新、卸载按钮独立操作，点击卡片其他区域查看详情。

插件按清单中的 `category` 归入技能（`skill`）、工具（`tool`）或扩展（`extension`）。分类描述主要用途，与授权、开关、分发渠道和实际贡献独立。新包应显式填写分类。普通 Markdown、Codex 和保存的技能文件归入技能，注册命令时写入工具分类。缺少分类的 v1 说明包默认归入技能，v2 作者包默认归入扩展，官方运行包默认归入工具。

设置页的分类导航和状态筛选可组合使用。命令行工具以本机命令是否可用判断已安装，其他插件使用实际安装记录。停用不改变安装状态。待处理还包括需要配置或有新版本的插件。

Feature 内部分开保存产品说明、操作知识和实现：

| 内容 | 职责 |
| --- | --- |
| `feature.json` | 稳定身份、展示说明、版本与贡献声明 |
| Skill Markdown | 按需读取的工具技术说明与参考资料 |
| 工具模块 | TypeScript 声明合同与实际 JavaScript 实现 |
| 标准 npm 包与资源 | 实现依赖、模板、图片及运行资源 |

一个 Feature 可以只有 Markdown，也可以同时提供多个工具与依赖。入口说明可以索引多个内部 Skill 文档，组合操作知识而不增加独立安装状态。内部资源随同一安装代次更新，所有导入都由同一能力库管理。npm 依赖沿用标准 API、README 与类型声明。

## 安装与默认引用

- **安装**：静态转换并准备依赖，核验文件与合同后原子发布。失败或取消不替换已有版本。
- **会话手选**：草稿、队列和发送请求只保存 `{id, generation}`，固定初始引用的安装版本；目录更新不替换已选代次，重新选择时才取得当前版本。
- **人员默认引用**：`Person.configuration.capabilities` 保存 Feature id。`ConversationContexts` 解析实际安装版本，与会话选择合并后优先展示摘要。仅主任务手选项预先激活运行依赖。底层 Skill 的完整贡献从安装清单解析，不由默认引用裁剪。职业方法来自人员配置，当前目标来自任务；展示用的 `prompt` 不自动追加为执行要求。
- **项目绑定** 本轮有绑定项目时，主进程为主任务和子任务装配内置「项目工具」`@velaros-ai/skill-project`。项目、人员和手选项的正文都按需加载。聊天框显示手选能力，解除全部项目绑定从下一轮生效。

`velaros:features` 按执行会话的安装代次发现和加载说明。`velaros:feature-center` 另可查询待启用或可安装的条目并请求批准。卸载与发送交错时，手选项已不在安装目录中则跳过该项。已安装的同名能力仍按原代次检查，升级后需要重新选择。人员默认项缺失会提示模型并保留其他可用项。仅说明变更不触发执行环境交接。工具合同、依赖和宿主授权的代次变化仍会触发交接。

每个执行上下文另行索引绑定项目与当前人员简历仓库中的根 `SKILL.md`、`skills/`、`.agents/skills/` 和 `.claude/skills/`。每个来源最多取 512 个入口，读取前 8 KiB 提取摘要。全局包内的子技能沿用父包代次和租约。具名协作者使用自身的人员技能，匿名子任务不继承主任务的人员技能或手选偏好。摘要用于匹配，技能正文通过本轮 id 加载。

每个程序使用启动时固定的 npm 环境，新加载的依赖从后续程序执行生效。安装代次直接来自注册处，不派生第二层启停身份；升级或卸载后的旧版本不能继续发起调用，在途环境仍由租约保护。

发行版用 Electron 执行 Node 脚本，仅预置 npm。辅助模型在任务开始时判断工具需求，优先复用本机命令，缺失时选择安装方案并走宿主审批。主模型也能主动申请缺少的命令。常用工具复用原卡片，Bash、Python 和 rg 归执行环境。详见[按需准备与评测](design/feature-lifecycle.md)。

在「设置 → 模型 → 辅助模型」可单独关闭默认启用的「自动沉淀技能」。技能草稿在对应回复下方展示，可展开查看，批准后保存，取消不生成。关闭不会删除已保存技能。当前工作流和审批边界见[插件生命周期](./design/feature-lifecycle.md)。

代码语义查询由 Desktop 直接装配 Project 的内置语言服务，通过 `velaros:code.query` 提供。程序所需的编译、格式化和测试工具使用项目自己的依赖及配置。

## 人员默认能力

服务器简历的 Markdown 配置头直接保存能力标识，例如：

```yaml
capabilities: ['@velaros-ai/skill-project', '@velaros-ai/skill-browser']
```

创建人员时将这些引用与技能正文、偏好一起保存为不可变快照，不再保存工具白名单。不同专业分别预载项目、浏览器或可视化说明，也允许空引用。项目技术说明位于 `resources/skills/project/SKILL.md`，指导模型从实际任务确认项目根、检索源码并核验修改。会话继续使用固定的执行目录。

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
  "prompt": "把这次工作整理成结论、依据与后续事项。",
  "instructions": "SKILL.md"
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

实现也可以在受控 Node 中导入 `velaros:host` 的 `invoke`。该 SDK 只允许当前 Feature 在 `sdkCapabilities` 中声明且获得授权的模块。派生调用保留父会话、执行身份、模式和取消信号，重新经过 Kernel、宿主确认策略与效果回执。只读工具不能经 SDK 派发写操作；调用途中仍会重新核对当前安装代次。

代码在独立 Node 进程中执行，安装包源码不在 Electron 主进程求值。普通 Node、npm 的文件、网络和子进程仍遵循当前本机执行权限；SDK 授权控制能力桥，不构成文件系统沙箱。

## V2 聊天与选区动作

可直接从「能力」安装[文本统计示例目录](../tests/fixtures/features/text-metrics)。打开可编辑的聊天，输入三行非空草稿并点击「统计草稿行数」，按钮旁会显示 `3`。在当前会话正文内选中两行文本并点击「统计选区行数」，同一个 `count` 导出会收到这次选择并返回 `2`。空行和纯空白行会被忽略。

`chat` 的入参字段可绑定 `chat.input`，`text-selection` 的入参字段可绑定 `selection.text`。只有点击时的文本会交给具名操作，每次上限为 65,536 个 UTF-16 码元。`when` 可要求当前项目已绑定，或要求指定依赖已启用且版本满足 `featureDependencies`。宿主会重新核对发起方和提供方的安装代次、声明的模块及其授权。

当前点击执行支持单文件、自包含的浏览器 ESM。锁定的 Platform `1.0.16` 要求具名函数在 `.d.ts` 中声明 `@OperationEffect none`。Chromium 专用 Worker 在独立来源中运行，有五秒时限。写操作、仅限 `execute` 的操作和需要 Node、npm、宿主 SDK 或网络的执行超出此入口的可用范围，宿主返回失败回执。`result: "inline"` 展示符合声明的字符串（至多 65,536 个 UTF-16 码元）、有限数值、布尔值或 `null`。`result: "none"` 或省略 `result` 会执行并校验结果，允许声明 `void` 并返回空值。超限、未导出的函数、声明不匹配以及执行中撤销均会报告错误。

原生回归覆盖两个界面的真实点击、入站字段校验、可选依赖版本变化、换代与租约释放。可在独立数据根下运行 `bun test ./tests/src/main/adapters/windows/FeatureActions.electron.test.mjs`。

## Markdown 与 Codex 导入

在「设置 → 能力 → 导入文件夹」选择 Feature 包目录，或选择含 `SKILL.md` 的 Codex 技能目录，例如 `/Users/me/.agents/skills/code-review`。在 macOS 选择窗口按 Command + Shift + G 可直接输入隐藏目录路径。导入 Codex 技能时，宿主保留技能目录及其相对资源，排除 `.git` 和 `node_modules`。自带的 `package.json` 作为辅助资源保留，宿主单独生成纯说明运行包。修改来源后需重新导入。

使用「导入文件」打开收到的 `.zip`、`.skill` 或 Markdown 文件。压缩包可含一个外层目录，多个子技能可统一放在 `skills/<名称>/SKILL.md`。设置页默认关闭依赖安装脚本。独立技能应分别导入。

要分享已安装的能力，点击卡片上的导出图标并保存 ZIP。作者包会带上清单、代码、说明和页面资源。所有目录层级都会过滤 `credentials.json` 和常见 SSH 私钥文件名。导出不会识别任意文件内容中的凭据，分享前仍需检查源码和配置。接收方导入后获得新的本机安装代次，对外 API 授权由接收方管理。内置能力和官方平台组件导出目录引用，接收方导入后会看到对应卡片，可选择启用或安装适合本机的版本。「Feature 开发」的 ZIP 还包含可供其他 Agent 直接读取的 `SKILL.md`、合同速查和可运行示例。

| 来源 | 转换行为 |
| --- | --- |
| 单个 `.md` | 从文件名和正文提取展示信息，生成轻量能力；文件内容原样保留 |
| `.zip`、ZIP 封装的 `.skill` | 流式解包后识别同一份原生或 Codex 格式，保留说明、元数据与相对资源 |
| 标准 `SKILL.md` 目录 | 识别 `name`、`description`，保留目录与相对资源 |
| Codex Skill | 可选读取 `agents/openai.yaml`，映射已支持元数据 |
| `agentSkill` 运行包 | 显式导入时保留 npm、工具合同与代码，包装为统一能力 |

Codex 字段映射：

| Codex 字段 | Feature 行为 |
| --- | --- |
| `SKILL.md` 的 `name`、`description` | 身份、简介的基础来源 |
| `interface.display_name` | 展示名称 |
| `interface.short_description` | 展示简介 |
| `interface.default_prompt` | 建议任务输入，不自动追加到执行目标 |
| `policy.allow_implicit_invocation` | 仅随来源文件保留，不转换为调用策略或权限 |
| `dependencies.tools` | 保留为工具依赖，并显示需要配置的说明 |

导入时保留源 YAML、未映射字段、说明正文、脚本和资源。格式转换不执行来源脚本，不根据文本推导额外权限，不自动连接工具依赖；依赖安装脚本由安装选项控制。

没有 npm 清单的导入项使用 `0.0.0`，实际文件版本由不可变安装代次标识。共同 Markdown 格式可以加载，来源里提到的外部工具、解释器或服务仍需当前环境实际提供。导入成功不代表脚本行为已经经过运行验证。独立导入一个文件时，只包含该文件；带相对资源的 Skill 应选择整个目录。

Codex 官方格式是含 `SKILL.md` 的目录，不要求 `.skill` 扩展名；本产品额外兼容以 `.skill` 命名的 ZIP 容器。解包拒绝越界路径、链接、重复文件和超量资源。Codex 规范参考：[官方 Skill 文档](https://developers.openai.com/codex/skills/)。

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

新版 Platform 还提供 `search({ query, limit })`，可检索全局、项目和人员技能。结果包含作用域和本轮 id，默认 5 项，最多 20 项。固定依赖升级前，使用工作流摘要中的 id 调用 `load`。

`load` 返回能力信息、资源目录与 Skill 正文。目录中的说明属于任务材料，宿主按当前授权执行操作。通过 `velaros:feature-center.request` 获取 `ready` 回执时，宿主刷新发起请求的执行会话，该任务可以继续使用已批准的能力。其他会话和已启动的程序仍按各自的安装代次及租约执行。

Platform 的公开 `@velaros-ai/capabilities/skills` 入口承担底层 npm 环境、合同编译与租约适配，所有入口共用安装流程。产品能力管理由 `FeatureService` 统一持有。

## 内置可视化

主会话的 `desktop.visualization` 工作流直接提示模型使用聊天内置的图表围栏。架构图与流程图无需预选或加载技能；只有需要数据格式等细节时才按需加载说明。复杂交互分支依赖当前会话已授权的 Widget 操作。内置可视化能力的稳定身份为 `visualization`。模型用正文的 `mermaid` 围栏展示流程与关系，用 `echarts` 围栏展示柱状图、折线图、饼图和散点图，用 Markdown 表格对照精确数值。两个渲染器都随应用打包。ECharts 围栏接收受控的 JSON 数据，Desktop 按需加载渲染器并在正文内展示。字段和示例见[可视化 Skill](../resources/skills/visualization/SKILL.md)。

专用渲染器无法表达的自定义 Canvas 或复杂交互可使用 `velaros:widget.show`。已有的 `feature:visualization.showMermaid({title, source})` 用于需要在 Widget 内运行 Mermaid 的情况，依赖 jsDelivr 上的 Mermaid 12.3.0。图示展示后直接汇总，收到生成或渲染错误时再修正。

展示回执只证明内容已交给界面。实际图形和交互需要通过浏览器或截图核对，不能将程序成功退出当作视觉验收。widget 的沙箱与持久化见 [HTML 工件](html-artifacts.md)。

## 存储与生命周期

- 当前数据根的 `features/` 集中存放用户安装内容和管理状态。在 `index.json` 的 `skills` 中按 `manifest.name` 查找已安装的外部包，记录的 `directory` 指向 `packages/<generation>/package/`。清单、Skill、代码和视图资源都位于该包目录。更新生成新目录，在途调用结束后回收旧代次。内置 Skill 的目录由注册表从只读介质的 `features/skills/` 解析。
- 数据根的 `desktop-profile.json` 独立保存首装规格，`features/activation.json` 保存启停选择和离线安装进度。共享核心遇到没有首装记录的数据根时临时使用 Lite，更新只选完整介质，由完整介质确定规格。`environments/`、`leases/`、`npm-cache/`、`downloads/` 以及 `staging/` 也位于同一根目录。导入副本使用 `staging/imports/`。Node/npm 的基础运行环境由桌面更新器独立复用。
- 只读安装介质将内置 Skill、官方目录元数据和 Pro 的离线归档放在应用资源的 `features/` 内。业务数据保存在各自的数据目录。对外分享使用功能中心导出的 ZIP。
- 发行端按当前平台提供官方运行资源和已发布的作者包，安装完成后在统一能力库生成新代次。
- 人员快照只保存默认 Feature id；实际 generation、grants 和依赖环境由主进程按本次装配解析。草稿和队列不持有另一套能力选择状态。

升级或卸载立即阻止旧能力桥的后续调用；已执行和后台任务使用的文件由环境租约保护。后台任务的退出与清理尚未确认时保留租约，确认释放后再回收未使用的运行资源。

## 开发与验证

主要接缝是 `FeatureImport`、`readFeatureDefinition`、`FeatureService`、`FeatureIpc` 和 `WorkspaceSession`。领域能力经 `@velaros-ai/capabilities/features` 等公开入口显式装配；基础 Runtime 经 `@velaros-ai/velaros` 公开入口消费。共享 UI 不解析人员默认引用，也不持有产品能力选择或 IPC 状态。

相关行为测试位于 `tests/` 对应模块，涉及导入、路径边界、安装失败与取消、授权代次和租约回收。人员默认引用、按需加载、宿主 SDK 与实际 widget 展示需按各自边界验证，不能以程序退出代替视觉检查。

验证范围与命令遵循 [开发约定](development.md)，真实运行使用隔离数据根下的 `dev:smoke`、CDP 或 velar-hooks。

依赖版本、来源提交和归档摘要以 `resources/runtime-snapshot.json` 为准。只经公开包入口消费固定依赖；依赖发布与 Desktop 快照更新遵循 [发布流程](release.md)，不将本机路径写入生产依赖。
