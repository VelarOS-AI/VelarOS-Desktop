---
name: VelarOS Mod 开发
description: 当用户要创建、修改、调试、校验或打包 VelarOS Mod，询问 velaros.mod.json、.velarmod、贡献轴、权限、Hook、Tool、Skill 或 Mod UI 规范时使用：按当前公开协议选择最小能力面，生成独立 Mod 项目，并完成官方校验、打包与导入交接。
argument-hint: 想让 Mod 提供什么能力（例如「加一个章节复核 Skill」「做一个搜索工具和资料页」）
spaces: [system, project]
version: 1.0.0
---

# VelarOS Mod 开发

帮助用户把一个需求做成可安装的 VelarOS Mod。默认目标是第三方可以独立维护、由用户导入的
`.velarmod`；只有用户明确要求修改 VelarOS Desktop 官方源码时，才使用编译期 Mod 私有接口。

## 先定开发档位

| 场景 | 应选档位 |
| --- | --- |
| 独立项目、第三方作者、用户本地使用或市场分发 | **外部 `.velarmod`**（默认） |
| 修改 Desktop 自带功能，且当前就在官方 Desktop 仓库中 | 官方编译期 Mod |

两档共用 `velaros.mod.json`、Loader、诊断和生命周期语义，但信任级与代码执行边界不同。
不要为了拿到更多宿主能力，把普通外部 Mod 擅自改成官方编译期 Mod，也不要把外部源码复制进
Desktop 仓库。

## 开工前的事实顺序

如果工作区里有 VelarOS Platform 或 Desktop 源码，先核对当前事实，避免照抄过期示例：

1. Platform 的版本化 schema：
   `packages/kernel/src/contracts/protocol/mod-manifest.ts`、
   `packages/agent/src/protocol/mods.ts`；
2. Platform 公开文档：`docs/mod-dev/`，重点读 `getting-started.md`、
   `package-format-v1.md` 和用到的 `axes/*.md`；
3. 目标产品宿主的兼容表。Desktop 看 `docs/mod-integration-guide.md`；
4. 最后以 `bun run mod validate` 的可执行校验结果为准。

文档、schema 和宿主实现不一致时，先按 schema 与目标宿主的当前实现完成用户任务，并明确指出
差异；除非用户要求维护 VelarOS 本身，不要顺手修改平台或宿主仓库。

## 把需求映射到封闭能力面

只选完成需求所需的最小贡献轴和权限。Mod 不能发明第四个 manifest section、新贡献轴、新 Hook
event 或任意宿主 API。

| 用户需求 | 当前接口 |
| --- | --- |
| 增加一段 Agent 规则 | `agent.contributes.promptSegments[].text` |
| 增加一项按需读取的工作方法 | `agent.contributes.skills` + `skills/<id>.md` |
| 增加一种子 Agent 职责 | `agent.contributes.subAgentTypes` + `agents/<id>.md` |
| 增加工具分类 | `agent.contributes.toolCategories` |
| 增加真实工具 | `agent.contributes.tools` + `handler.type="command"` + `tools/*.mjs` |
| 观察或拦截 Agent 生命周期 | `agent.contributes.hooks` + `handler.type="command"` + `hooks/*.mjs` |
| 组合工作区工具配方 | `agent.contributes.spaces` |
| 增加设置项 | `ui.settings` |
| 增加入口、按钮、侧栏、工具卡或页面 | `ui.dock` / `ui.actions` / `ui.sidePanels` / `ui.toolCards` / `ui.pages` |

Desktop 当前没有 `turnContextSources` 与 `executionModes` 的真实落点；普通 Mod 不要把它们写进
`requiredAxes`。外部包也不能执行任意 Electron/Node main 代码，不能自行注册 IPC、后台服务、
Kernel module、任意路由或 Desktop 私有 React 注册点。遇到这些需求，说明当前边界并改用已有的
声明式能力；没有等价能力时如实报告，不要用 Hook 伪装成通用 main 扩展。

## 标准源码结构

源码目录用于开发；交给用户安装的标准单元必须是**一个** `.velarmod` 文件。

```text
my-mod/
├── velaros.mod.json          # 必需，身份与能力声明的唯一入口
├── skills/<skill-id>.md      # 可选
├── agents/<type-id>.md       # 可选
├── tools/<handler>.mjs       # 可选，受控 Tool command
├── hooks/<handler>.mjs       # 可选，受控 Hook command
└── panels/<view>.html        # 可选，T2 沙箱界面
```

不要提交 `node_modules`、构建缓存、密钥、token 或用户数据。包内路径只用 `/`，不得包含绝对路径、
`..`、反斜杠、符号链接或大小写/Unicode 规范化后重名。

当前 v1 包限制：压缩包不超过 32 MiB，解压后不超过 128 MiB，最多 512 个文件，目录最多 8 层，
单条路径最多 240 字符；加密 ZIP、CRC 错误和异常压缩比都会被拒绝。不要靠拆包、改名或重复路径
绕过限制，应缩小静态资源或拆分 Mod 职责。

## Manifest 铁律

`velaros.mod.json` 是 strict 的 `module` / `agent` / `ui` 分节信封：

- `module` 是必需节；有 Agent 贡献时才写 `agent`，有产品 UI 贡献时才写 `ui`；
- 有 `agent` 时，`module.id === agent.id`，两节 `version` 保持一致；
- 版本必须是 `x.y.z`；已发布内容改变就升级版本，不能用相同版本替换不同产物；
- `module.permissions` 是安装器与 broker 执法的权限上界；`agent.permissions` 只是领域元数据，
  若写就与前者完全一致；
- `module.provides` 只声明真实 callable capability。纯 Prompt、Skill、Hook、Tool 或 UI Mod 通常
  写 `[]`，不能拿它当 Agent 路由标记；
- 外部未签名包的构建意图写 `agent.trust: "local-dev"`。信任由宿主扫描、验签并盖章，manifest
  自报 `marketplace-signed` 或 `bundled-official` 不能提升权限；
- `requiredAxes` 只列“缺少就完全不能工作”的 Agent 轴，而且必须是该 Mod 实际贡献的轴；
- 未知 section、字段、枚举、权限、重复主键、缺失绑定和冲突都应拒载，不能依赖静默忽略；
- `module.isolation` 是 Kernel module 部署元数据，不是 Tool/Hook command 的执行开关。普通外部
  Mod 使用 `"in-process"`，不要为了 command handler 写 `sidecar`。

最小的 Prompt + Skill Mod 可以从这份 manifest 开始，再删除不需要的贡献：

```json
{
  "module": {
    "id": "acme.writing",
    "version": "1.0.0",
    "apiVersion": 1,
    "provides": [],
    "requires": [],
    "optionalRequires": [],
    "permissions": [],
    "isolation": "in-process"
  },
  "agent": {
    "id": "acme.writing",
    "version": "1.0.0",
    "publisher": "Acme",
    "displayName": "Writing Helper",
    "description": "提供写作提示和章节复核技能。",
    "manifestSchemaVersion": 1,
    "engines": {
      "velaros": "*",
      "agent": "*",
      "shell": { "desktop": "*" }
    },
    "trust": "local-dev",
    "permissions": [],
    "requiredAxes": ["promptSegments", "skills"],
    "contributes": {
      "promptSegments": [
        {
          "id": "acme.writing.guidance",
          "stability": "stable",
          "priority": 100,
          "text": "写作时保持人物称谓、时间线和既有事实一致。"
        }
      ],
      "skills": [
        {
          "id": "acme.writing.chapter-review",
          "name": "章节复核",
          "description": "检查章节中的设定、时间线与人物一致性。",
          "skillKind": "capability",
          "spaces": ["system", "project"],
          "priority": 70
        }
      ]
    }
  }
}
```

同时创建 `skills/acme.writing.chapter-review.md`。这个 Markdown 文件只放 Skill 正文；Skill 的
id、名称、空间与优先级以 manifest 为准，不靠正文 frontmatter 越权覆盖。

## Tool 与 Hook 的代码边界

外部 Tool 和 Hook 的代码都必须通过 `handler.type: "command"` 进入宿主受控子进程，包内代码
不会被动态 import 到 Electron main。

### Tool

- `name` 必须是全宿主唯一的 `namespace:tool` canonical id，例如 `acme.notes:search`；
- command Tool 必须声明 `categoryId` 和根类型为 `object` 的标准 JSON `inputSchema`；
- 声明同 Mod 自己的 `toolCategories` 可以降低与别的 Mod 冲突的风险；
- `module.permissions` 至少包含宿主固定要求的 `agent:tools`、`process:exec`，再加工具与 handler
  声明的权限；
- `handler.entry` 只能指向包内真实 `.js` / `.mjs` / `.cjs` 相对路径。

```json
{
  "toolCategories": [
    {
      "id": "acme.notes.knowledge",
      "label": "Acme Notes",
      "description": "查询 Acme Notes 数据。"
    }
  ],
  "tools": [
    {
      "name": "acme.notes:search",
      "categoryId": "acme.notes.knowledge",
      "summary": "Search the note index.",
      "readOnly": true,
      "permissions": ["fs:read"],
      "inputSchema": {
        "type": "object",
        "properties": { "query": { "type": "string" } },
        "required": ["query"],
        "additionalProperties": false
      },
      "handler": {
        "type": "command",
        "entry": "tools/search.mjs"
      }
    }
  ]
}
```

Tool command 从 stdin 读取一个 v1 JSON 信封，真正参数在 `input`；stdout 只写一个 JSON 结果，
日志写 stderr。输入最多 512 KiB，stdout 与 stderr 合计最多 64 KiB。不要假设继承宿主 PATH，
不要输出非 JSON banner，也不要无限输出。

```js
let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  raw += chunk
})
process.stdin.on('end', () => {
  const request = JSON.parse(raw)
  const query = String(request.input?.query ?? '')
  process.stdout.write(JSON.stringify({ query, items: [] }))
})
```

command 默认处于只读进程沙箱；只有声明并获批 `network` 才开放网络，只有确有必要、明确说明
风险并获批 `process:exec:unsafe` 才关闭进程沙箱。不要把 `process:exec:unsafe` 当兼容性开关。

### Hook

Desktop 当前真正派发：`tool-call:before`、`tool-result:after`、
`turn-context:assemble`、`session:start`、`session:end`。其他协议 event 即使能声明，也不能当成
Desktop 已运行证明。

- 外部 Hook 的 `module.permissions` 至少包含 `agent:hooks`、`process:exec`；
- `blocking` 可在有结果面的事件上拦截/改写；`background` 只观察，返回值不会改变主链；
- Hook 只能让策略更严格。改写后的 Tool 调用仍必须经过完整策略、审批和权限门；
- `matcher` 字段间是 AND、字段内列表是 OR；默认超时 5 秒，可写 100–30000ms；
- stdout 只写该 event 允许的 JSON outcome，日志写 stderr。

## UI 信任梯

外部 UI 只能用目标宿主公开的 `ui` 协议：

| 档位 | 载体 | 外部使用边界 |
| --- | --- | --- |
| T1 | 声明式 CardKit | 已允许的信任级均可用 |
| T2 | 内联 HTML 或包内 `.html/.htm` | iframe 沙箱；普通 `local-dev` 可用 |
| T3 | 包内 `.js/.mjs` 原生模块 | 只允许 `bundled-official` 或宿主验签通过的 `marketplace-signed` |

普通未签名 Mod 要自定义布局时优先 T2。`ui.pages[].id` 使用局部小写 slug，只声明标签、图标、
排序、侧边栏可见性和 renderer；不要写 `path`、`pageId` 或 `globalId`，全局 id 与
`/mods/<encoded-mod-id>/<local-id>` 路径由 Host 派生。声明式命令只用宿主闭集，例如
`send-prompt`、`open-panel`、`invoke-capability`、`open-url`；不能嵌入任意函数。

## 权限最小化

Desktop v1 公开权限目录为：

- 常规：`fs:read`、`browser:control`；
- 敏感：`network`、`memory:read`、`system:open`、`screen:capture`；
- 高风险：`fs:write`、`memory:write`、`input:control`、`process:exec`、`agent:execute`、
  `agent:hooks`、`agent:tools`、`process:exec:unsafe`。

只声明真实执行路径会请求的权限。manifest 声明、导入时勾选、运行时 broker 和操作系统自身权限
是连续的四道门；过了前一道不代表后面自动放行。Agent 不得替用户伪造信任确认、勾选高风险权限
或声称 TCC/系统权限已经批准。

## 校验、打包和交接

先定位 VelarOS Platform 开发仓库：它的 `package.json` 应有 `mod` script，且
`scripts/mod/velaros-mod.mjs` 存在。不要自己用通用 ZIP 工具拼包，也不要只把 `.zip` 改扩展名。

在 Platform 仓库依次运行：

```bash
bun run mod validate /absolute/path/to/my-mod
bun run mod pack /absolute/path/to/my-mod /absolute/path/to/dist/my-mod-1.0.0.velarmod
bun run mod validate /absolute/path/to/dist/my-mod-1.0.0.velarmod
bun run mod inspect /absolute/path/to/dist/my-mod-1.0.0.velarmod
```

普通开发者不能使用 `--bundled`。发布或签名属于额外授权范围；用户只要求“开发/打包”时，不要
擅自签名、上传、发布或替换同版本产物。

如果本机没有 Platform 开发工具，仍可完成源码、静态检查和 command handler 测试，但必须明确
标注“尚未生成/验证 `.velarmod`”，并请用户提供官方工具路径；不要把手工 ZIP 冒充标准产物。

打包成功后，把 `.velarmod` 交给用户在 Desktop 的 Mods 页拖入或选择。提醒用户核对身份、版本、
签名状态、文件数、贡献轴和完整权限清单，再亲自确认信任与权限。安装后根据详情页判断：

- `active`：全部声明轴生效；
- `partial`：部分轴在当前宿主没有落点；
- `rejected`：读取具体诊断修 manifest、权限、绑定或冲突；
- `inactive`：尚未启用或已停用。

## 完成标准

结束前逐项确认：

- 需求已映射到最小的已公开贡献轴，没有旁路 Loader；
- manifest 身份、版本、信任意图、兼容范围、`requiredAxes` 和权限相互一致；
- 所有声明的 Skill、子 Agent、Tool、Hook 和 UI entry 都有包内真实文件；
- Tool/Hook command 能以示例 stdin 独立运行，stdout 是合法、有界 JSON，日志只进 stderr；
- source 与 archive 都通过官方 `validate`，archive 通过 `inspect`；
- 最终报告列出源码目录、`.velarmod` 路径、贡献轴、权限、验证结果和仍需用户完成的导入确认。

不要把“manifest 能解析”说成“目标宿主全部支持”，不要把 macOS 的测试说成 Windows 真机证明，
也不要把尚未完成的用户信任、系统授权或安装步骤说成已经完成。
