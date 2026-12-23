# VelarOS 本机 HTTP API

启用「本机 API」后，已登录用户可在 Feature 详情的应用授权面板查看实际监听地址、选择操作和资源，并签发应用凭据。默认地址为 `http://127.0.0.1:48742`。原生客户端通过 `Authorization: Bearer <token>` 发起请求。令牌仅在签发或轮换时展示一次。轮换会立即使该应用的旧令牌失效。

## 发现和调用

| 方法和路径                            | 所需 scope                  | 资源和响应                                                                                                 |
| ------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `GET /v1/capabilities`                | `capabilities:read`         | `{ "capabilities": [...] }`，按当前授权、本机许可及 Feature 开关筛选                                       |
| `GET /v1/scheduled-tasks`             | `tasks:read`                | `{ "tasks": [...] }`，只返回 `scheduled-tasks` 授权内任务的 `id`、`name`、`enabled`、`readiness`、`nextAt` |
| `POST /v1/scheduled-tasks/{id}/pause` | `tasks:pause`               | `id` 为本机任务 UUID，暂停成功返回 `204`                                                                   |
| `POST /v1/feature-operations/{id}`    | `feature-operations:invoke` | `id` 来自发现响应。请求 `{ "input": ... }`，成功返回操作结果的 JSON 值                                     |

前三条路由使用空请求体。作者操作使用 `Content-Type: application/json` 和 UTF-8，整个请求体最多 65,536 字节。无参数的作者操作传 `{ "input": null }`。路径区分大小写，只接受声明的形式。浏览器来源请求会被拒绝。

每条发现记录含 `scope`、`feature`（宿主 provider 的所有者）、`method`、`path`、`version: 1`。可枚举的资源还含 `options`，其中每个 `{ id, label, identity? }` 都是此应用可访问的当前资源。`label` 提供 `zh-CN` 和 `en-US`。作者操作的 `identity` 含 `featureId`、`version`、`generation`、`operation`。客户端直接将相应选项的 `id` 代入路径。

无有效凭据返回 `401`。scope、本机许可、Feature 开关或资源授权拒绝调用时返回 `403`。不支持的方法在调用者有权访问该路径时返回 `405` 和 `Allow`。服务端在异步读取后重新核对权限，再发出结果。调度器也会在排队的暂停操作实际修改任务前重新核对。

## 桌面授权

可信 renderer 通过 `publicApi.list()` 获取 `{ endpoint, apps, catalog }`。`catalog.operations` 提供操作文案、所属 Feature 及关联的资源键。`catalog.resources` 提供每类资源的键、文案、`allowAll` 和可选的 `options`。设置页据此提供选项或 ID 输入框。未登录时返回空目录。已登录时，即使监听器关闭，仍可查看应用并撤销其凭据。

```json
{
  "appId": "com.example.reports",
  "name": "Reports",
  "scopes": ["capabilities:read", "tasks:read", "feature-operations:invoke"],
  "resources": {
    "scheduled-tasks": ["845e19ca-11d8-4bf1-b9fe-67e4190e5258"],
    "feature-operations": ["<从当前目录选取的操作 id>"]
  }
}
```

资源身份由资源键和该键下的 ID 共同决定。新签发时省略 `resources` 或传 `{}`，均表示没有资源授权。`setScopes` 省略 `resources` 保留原映射，传入映射即整体替换，传 `{}` 清空。`"all"` 仅适用于明确声明 `allowAll` 的资源，包含签发数据根中的现有和未来资源。作者操作必须逐个勾选。

凭据绑定账号、登录会话族和数据根，磁盘只保存令牌摘要。退出登录、撤权或轮换对后续请求及进行中的权限复核立即生效。资源映射使用第 2 版授权文件。曾使用第 1 版实验格式的应用需在设置中重新签发。

## 接入受信 provider

主进程装配时将宿主实现传给 `new PublicApiProviderRegistry(providers)`。每个 provider 声明 `owner`、可选的 `resources` 和 `operations`。每个操作声明 `method`、`path`、`scope`、设置页 `label`、可选资源键、Zod `input` 和 `handle`。无请求体的操作使用 `NoPublicApiBody`。宿主拒绝重复的所有者、scope、资源键及同一 HTTP 方法下相互重叠的路径模板。

资源声明通过 `matchesId` 约束路径参数。手填 ID 的资源提供 `owns(id)`，可枚举资源提供实时 `options()` 作为所有权快照。两种资源都在调用时检查当前归属。`handle` 接收已解析的输入和 `{ resourceId, recheck }`。写操作把 `recheck` 交到业务提交点。读操作可返回同步投影函数，在权限复核后用 `view.allows(id)` 过滤集合。计划任务实现在 `ScheduledTasksPublicApiProvider.ts`。

受控作者 Feature 通过包清单 `contributes.api[].id` 声明自身操作。宿主从已安装且启用的受控包构造 `ControlledAuthorApiSource`。`list()` 提供绑定和本地化文案，`invoke(binding, input, beforeCommit)` 解析对应安装代次的模块，校验操作合同并在沙箱中执行。路由、处理器和授权策略均由宿主管理。

作者资源 ID 为 UTF-8 编码的 `JSON.stringify([featureId, version, generation, operation])` 的无填充 Base64URL。升级或重装后需重新选择新 ID。停用或移除包后，旧 ID 随即失去访问权。发布者身份沿用受控分发 ID 规则。单个 Feature 的绑定重复或跨代次有歧义时，宿主将该 Feature 从当前选项中移除，其他 Feature 继续可用。
