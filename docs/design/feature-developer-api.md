# Feature 开发者 API 设计稿

本稿记录 Lite 与 Pro 共用的扩展设计。当前宿主 API 为 `1.0.0`，支持 v2 声明、侧栏和设置页、聊天与文本选区动作、必需和可选依赖，以及受控作者包通过 `contributes.api` 提供的纯操作。第三方后台服务、预览器和通用视图 SDK 属于后续设计。安装与分发要求、本机 MCP 服务及已交付的扩展点见[现行 Feature 文档](../features.md)。

内置与外部 Feature 编写同样的贡献清单。Desktop 从随包索引或经验证的外部安装记录确定交付来源，作者自己的清单不能把下载包声明成受信任的内置包。内置 Feature 随 Desktop 更新、在功能中心启停；外部 Feature 另外支持安装、独立升级和卸载。Pro 预置的外部包仍可独立升级或卸载。

## 选择最少的定义

| 要交付的功能 | 作者提供 | 宿主负责 |
| --- | --- | --- |
| Skill 或操作规范 | 一份 Markdown，按需附参考资料 | 导入、发现、按需读取，保留项目或用户作用域 |
| 可调用的功能 | 具名操作的输入输出、效果、实现入口 | 参数校验、注册、授予调用权、执行与取消 |
| 用现有操作增加一个 UI 动作 | 展示位置、标签、目标操作及参数来源 | 挂载入口、收集输入、执行操作、展示结果 |
| 独立页面、预览器、后台服务 | 归档内的视图或服务入口、宿主版本要求和所需权限 | 隔离加载、启停、故障恢复、版本切换 |
| 外部服务连接器 | 服务操作、连接参数、需要的网络及凭据权限 | 用户绑定连接，按授权执行请求，管理凭据和撤销 |

以「每周汇报」为例，只需导入一份 `SKILL.md`。现有 Desktop 已支持识别这样的目录。宿主生成安装记录，用户或人员可以引用它。这个包没有程序、页面或网络权限。

```markdown
---
name: weekly-report
description: 将用户提供的本周工作记录整理成周报。
---

按已完成事项、未决问题和下周计划整理记录。每条进展保留用户给出的依据。
```

## 一个可执行功能怎样进入 UI

以下示例给已选文本增加「统计非空行」操作。作者定义一次 `count`，并声明希望把它挂在文本选区菜单。宿主负责显示动作和结果，整个本地 Feature 只需三个文件。

`feature.json`

```json
{
  "schemaVersion": 2,
  "id": "text-metrics",
  "name": "文本统计",
  "description": "统计所选文本的非空行数。",
  "version": "1.0.0",
  "hostApi": "^1.0.0",
  "runtime": {
    "modules": [
      {
        "module": "feature:text-metrics",
        "entry": "provider.mjs",
        "contract": "provider.d.ts"
      }
    ]
  },
  "contributes": {
    "actions": [
      {
        "id": "count-selected-lines",
        "slot": "text-selection",
        "label": "统计非空行",
        "call": { "module": "feature:text-metrics", "operation": "count" },
        "input": { "text": { "from": "selection.text" } },
        "result": "inline"
      }
    ]
  }
}
```

`provider.d.ts`

```ts
/** 统计非空行。
 * @OperationEffect none
 */
export function count(input: { text: string }): Promise<number>;
```

`provider.mjs`

```js
export async function count({ text }) {
  return text.split(/\r\n|\r|\n/).filter(line => line.trim().length > 0).length
}
```

`runtime.modules` 复用已有的实现与类型声明形式。V2 允许纯工具包省略说明文件。`contributes.actions` 是新增部分，`slot`、`from` 和 `result` 由宿主 API 定义为有限枚举。这里的 `selection.text` 仅在用户从该选区触发操作时提供。宿主在安装时验证操作存在、输入匹配且可在该位置使用。若另一 Feature 已公开兼容的操作，作者可以只声明依赖和 `actions`，引用对方的公开操作，沿用原调用者的授权。

复杂视图可声明 `contributes.pages`，提供 `id`、`slot` 和指向归档内 HTML 的 `view`。规划中的视图消息桥可请求已声明的操作。规划中的后台服务可通过 `contributes.services` 声明 `id`、归档内 `entry` 与 `start` 时机，例如 `onEnable`；宿主为该安装代次持有启动、就绪和停止句柄。视图加载、服务启动与分发信任边界见[Lite/Pro 总体设计](desktop-lite-pro-features.md)。

## 扩展点与冲突规则

参考 VS Code，作者在清单中声明菜单、命令和视图，宿主可按首次命令或视图访问激活实现，并可使用上下文条件控制 UI。自定义编辑器用全局唯一的视图标识及文件匹配条件参与选择。Desktop 借用这些机制，以下合并、授权和生命周期规则由 VelarOS 自行定义。[贡献点](https://code.visualstudio.com/api/references/contribution-points) · [激活事件](https://code.visualstudio.com/api/references/activation-events) · [上下文条件](https://code.visualstudio.com/api/references/when-clause-contexts) · [自定义编辑器](https://code.visualstudio.com/api/extension-guides/custom-editors)

| 资源 | 合同 |
| --- | --- |
| 页面、命令、设置、订阅 | 注册键由「稳定 Feature ID、贡献类型、局部 ID」组成，Feature ID 绑定已核验的发布者。两个包都可将页面命名为 `overview`。宿主生成独立路由和存储命名空间。相同注册键重复、占用宿主保留 ID、引用未导出的操作，均在提交快照前报错 |
| 菜单、聊天动作、侧栏 | 允许多项贡献。宿主先按已定义的分组和位置排列，同组以稳定注册键打破平局。显示条件 `when` 只读宿主发布的上下文键，例如已绑定项目、依赖已启用。执行操作时仍重新核验输入、身份、资源范围与权限 |
| 文件预览 | 注册时声明支持的扩展名或媒体类型。先应用用户为该类型保存的可用选择，再匹配扩展名，然后匹配媒体类型。最高匹配层有多个候选时提供选择并可记为默认。默认提供者被停用后重新解析，全部缺席时沿用基础查看方式。结果不受安装顺序影响 |
| 独占服务与版本切换 | 宿主授予独占资源的唯一句柄。另一个 Feature 请求占用时返回冲突及可见的持有者。升级先验证并准备新代次；持久化和新快照由同一次串行切换提交，旧代次退出准入后再交接。切换失败可恢复旧服务 |
| 跨 Feature 依赖 | 每个依赖声明 Feature ID、兼容版本和必需或可选。激活前检查必需项和依赖环。必需项失效时暂停依赖方并保留数据；可选项失效时只撤回对应的动作。调用只能经过提供者的公开操作，并沿用原始调用者权限 |

**外部页面示例。** 下面是外部 Feature `project-report` 的清单片段。`featureDependencies` 指产品级能力依赖；普通 npm 依赖仍由 `package.json` 管理。宿主可从 `pages` 推导首次打开页面的激活时机。

```json
{
  "featureDependencies": [
    { "id": "scheduled-tasks", "version": "^1.0.0", "optional": true }
  ],
  "contributes": {
    "pages": [
      { "id": "overview", "label": "项目周报", "slot": "sidebar", "view": "ui/overview.html", "when": "project.bound" }
    ]
  }
}
```

用户打开周报页时，宿主加载归档内的视图，传入当前项目的授权句柄。定时任务可用时，周报页可以经 SDK 调用其公开的创建计划操作，照常进入试跑、工作流确认和调度流程。用户停用定时任务后，周报页收到能力变更通知并撤下定时入口；已经打开的旧页面再次调用也会被宿主拒绝。停用周报会同时释放该代次的页面、订阅和句柄。

### 扩展点怎么演进

每个正式扩展点在公共合同中登记字段和类型、首个支持版本、激活时机、实例数、合并或选优规则、所需权限、停用清理及失败结果。平台维护者从同一份合同产出 SDK 类型、清单校验规则和 API 参考，并让文档中的示例进入合同测试。内置 Feature 同样受这些规则约束。增加可选字段可作兼容更新；改变已有字段语义、权限或生命周期时发布新合同版本并注明适用的 Desktop 版本。运行时故障按 Feature 和代次报告，单个视图出错时其余页面继续可用。

## 三类使用者

| 使用者 | 面向它的接口 | 权限怎么决定 |
| --- | --- | --- |
| Feature 作者 | 清单、扩展点、类型合同和受控宿主 SDK；在执行模块中按需使用 `context.host.invoke` | 清单请求、宿主策略、用户授予和当前执行范围的交集 |
| Desktop 与会话 | 设置中的功能中心、当前上下文能发现的工具与 UI 贡献；`features.load` 读取已安装能力 | 发行可见性、安装与启用状态、项目或会话作用域及调用方权限 |
| 外部应用 | 用户启用「MCP 服务」后，可通过 `/mcp` 发现并调用获准对外提供的操作 | 操作显式对外声明、发行策略允许、应用获得独立授权，并在调用时核验资源归属 |

文本统计作者可在同一份 `contributes` 内增加下列声明，同时保留选区动作。受控发布使用 `@publisher/name` 身份。`id` 是供本机应用授权的操作标识，`call` 引用该包 `runtime.modules` 内已有的具名导出。宿主从 `contract` 检验无副作用的操作及参数、返回值，用 `feature-operations:invoke` scope 和逐操作资源授权签发凭证。

```json
{
  "api": [
    { "id": "count-lines", "label": "统计非空行", "call": { "module": "feature:text-metrics", "operation": "count" } }
  ]
}
```

客户端使用 `velaros_capabilities` 获取已授权的操作 `id` 后，调用 `velaros_invoke_feature`，传入 `{"id":"已授权操作 ID","input":{"text":"one\ntwo"}}` 可得 `2`。UI、Agent 和外部应用各自遵循原调用者的授权。内部定时任务也以同一个 `scheduled-tasks` 身份提供页面、Agent 包和受控的 MCP 工具。面向 Agent 的包使用 `instructions` 及已声明的模块贡献。名称、对外说明的语言规则和 Agent 请求安装的接口见[现行合同](../features.md)。

## 来源、发布和版本

- **身份。** Feature 沿用稳定 `id`。发行端将 ID 或命名空间绑定到已验证的发布者，来源标识与当前安装代次分开保存。官方包、审核通过的第三方包和内部包使用相同的清单。Lite 在线安装、Pro 介质预装和本机导入均经过同一个注册入口；导入包保留本机来源，不能覆盖另一发布者的同名能力。
- **发布范围。** 作者可以申请内部测试、指定账号或公开发布，发行服务实际决定可见范围与可下载资产。未开放能力仍可在内部环境用同一套 API 开发和启用。普通用户的目录、模型发现和对外 API 仅返回其有资格使用的能力。内部包进入公开目录时沿用原 ID，对外调用另行选择。
- **开发验证。** 开发宿主使用单独的数据目录，通过同一路径依次完成解析清单、验证引用、安装、启用、触发、停用。验证报告应指出出错的字段和原因，例如 UI 声明引用了缺失操作，或 `entry` 指向归档外。发布系统用同一版 schema、类型和样例生成文档、校验包并试装。
- **兼容性。** `schemaVersion` 描述清单格式，`hostApi` 描述所用扩展点的宿主版本，`version` 属于功能包。宿主支持的扩展点内，作者可以单独发布新版。新增操作权限需重新授权。只有需要新增宿主扩展点的功能才依赖新版 Desktop。

首轮验收应让一位作者仅凭本文、公开的 schema、SDK 和开发宿主，完成一个 Skill 和一个带 UI 动作的 Feature；随后用同一归档分别在 Lite 在线安装、Pro 介质预装，再以内部测试和公开两种分发范围验证发现、调用与卸载。当前实现与拟议接口应在发布的开发文档中持续标注版本和可用状态。
