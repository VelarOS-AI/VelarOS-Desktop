---
name: 浏览器自动化与 recipe
description: 当你要在浏览器空间稳定地操作网站——点击填表老是选错元素、页面没加载完就动手、同一套流程要重复跑很多遍想固化成 recipe，或要用 browser:user_scripts 给站点装自动注入脚本时使用：讲清定位与等待策略、recipe 的生成/预检/执行闭环、用户脚本的确认协议。
argument-hint: 要自动化的网站流程（例如「登录后导出报表」「批量搜索并抓结果」）
spaces: browser
version: 1.0.0
---

# 浏览器自动化与 recipe

三个工具是同一条路上的三段：

| 阶段 | 工具 | 什么时候 |
| --- | --- | --- |
| 手动操作一遍 | `browser:act` | 第一次做、只做一次、流程还没稳 |
| 固化成可重跑的流程 | `browser:recipe` | 同一套动作要跑很多遍 |
| 给站点装常驻脚本 | `browser:user_scripts` | 每次进这个站都要自动执行一段 JS |

前置：全都要求已经用 `browser:enter_site` 进入站点会话。`browser:act` **不能**用来进出站点模式。

## 一、稳定操作（browser:act）

### 定位优先级

1. **`action=target` + 稳定 selector** —— 首选。`target` 支持 css 等定位提示，
   优先用 `data-testid`、`name`、`id`、`aria-label` 这类不会随样式变的属性。
2. **坐标点击（`action=click_coordinates`）** —— **兜底**。只有实在定位不到（canvas、
   第三方 iframe 里的自绘控件）才用。坐标随视口、缩放、滚动位置全部漂移，
   写进 recipe 基本等于下次一定跑偏。

定位不到元素时，先 `browser:inspect_page` / `browser:query_elements` 看清结构，
不要靠猜 selector 连试五次。

### 必填字段的坑

| 动作 | 必须一起给 |
| --- | --- |
| `targetAction: "fill"` / `"select"` | `value`（select 多选传字符串数组） |
| `action: "drag"` | `source` **和** `target` |
| `action: "set_page_zoom"` + `zoomAction: "set"` | `zoomFactor` |
| `action: "navigate"` | 只给 `url` 即可，系统按 goto 处理 |

### 等待，而不是重试

页面是异步的。点完提交立刻去读结果 = 读到旧内容。三种等法按精确度排序：

- `action: "wait_for_selector"` + `state: "visible"` —— **最好**，等你真正要的那个元素。
- `action: "wait_for_text"` —— 等正文出现某段文字，适合没有稳定 selector 的结果页。
- `action: "wait"` + `loadState: "networkidle"` —— 最粗，适合「整页重载」这一档。
  别拿它当万能睡眠。

滚动（`action: "scroll"`，`direction` + `amount`）常用来触发懒加载，滚完仍要等元素出现。

### 视口与环境模拟

`set_viewport`（宽高）复现移动端布局；`configure_emulation` 可以设 `colorScheme`、
`networkThrottling`（如 `slow-3g`）。慢速网络下所有等待都要相应放宽。

> 撞上登录墙 / 验证码 / 支付页时**停下来交给用户**，不要试图自动绕过。

## 二、固化成 recipe（browser:recipe）

recipe 是当前站点的可重跑流程骨架 + 运行记录，落在 browser 工作区里。

### 闭环

```
generate_skeleton → read_skeleton → run_skeleton(dryRun:true) → run_skeleton(inputs) → read_run
```

- **`generate_skeleton`** —— 从当前页面生成草稿。`template` 选 `search` / `login` 等，
  `name` 给个能认出来的名字。也可以用 `generate_skeleton_from_snapshot` 从已存快照生成。
- **`read_skeleton`** —— 读回步骤看看它猜得对不对，`maxSteps` 控制读多少。
- **`run_skeleton` + `dryRun: true`** —— **第一次跑新 recipe 必须先预检**。它会告诉你每一步
  的目标有没有命中，而不是真去点。命中率不对就回头改 selector，别直接真跑。
- **`run_skeleton` + `inputs`** —— 确认命中后真实执行。`inputs` 填模板变量
  （例如 `{ "q": "VelarOS" }`）。
- **`read_run` / `rerun_from_run`** —— 读历史运行记录；基于历史重跑时**必须重新传 `inputs`**，
  它不会沿用上次的值。

### 别做的事

- 别用 `browser:recipe` 读普通工作区文件——那是 `browser:files` 的活。
- 别跳过 dryRun 直接真跑一个刚生成的 skeleton。生成器是启发式的，第一次几乎总有步骤要改。

## 三、站点常驻脚本（browser:user_scripts）

给一个网站装一段「下次进来自动跑」的 plain JavaScript。

### 确认协议（这是安全约束，不是流程建议）

- **`create` 总是以 disabled 保存。** 保存后先把 `name` / `match` / `world` / `runAt`
  **展示给用户**，得到**明确确认**再调 `set_enabled`。
- **`update` 改了代码或执行范围后会自动 disabled**，必须重新确认后才能再启用。
- 未经用户明确确认，**不要**启用脚本、**不要**扩大 `match` 范围、**不要**切到 `main` world。

绕过这三条 = 你在用户没同意的情况下往他每次访问的网站里注入了代码。

### 写规则

- **`match` 用精确 host/path**，例如 `https://example.com/reports/*`。避免 `<all_urls>`——
  那等于给全网所有站点注入。
- **不要**为内部页、`file:` 或非 http/https URL 创建规则。
- **元数据只认 VelarOS 契约字段**：`name` / `match` / `world` / `runAt` 都是工具参数。
  不要学油猴从 JS 源码注释头里推断——这里根本不解析注释。
- `world` 默认 `isolated`（脚本看不到页面自身的 JS 对象，但能操作 DOM）。
  只有脚本**必须**访问页面自己的全局对象时才考虑 `main`，而且要用户确认。
- `runAt`：`document-end` 是安全默认。

### 运维

- 用 `list` 看摘要；只有确实要看源码时才 `read`（源码进上下文很贵）。
- `run_now` 立即执行一次，但**仍会校验当前 URL 是否匹配脚本规则**——不匹配就不会跑。
- **禁用或删除不会回滚已经执行过的副作用**，要干净状态得刷新页面。
- external CDP 与 `document-start` v1 会返回 `unsupported`——它**不会伪报注入成功**，
  看到 unsupported 就是真没注入，换 `runAt` 或换运行时。
- 脚本按 document + revision 幂等，单个脚本失败不会阻断页面或其它脚本。
