# Workbench 对齐巡检（2026-08）

> **性质**：一次性只读巡检报告，不是活契约。**巡检未改动 Workbench 任何代码**。
> **对象**：`../VelarOS-Workbench` @ `58fd4a3`（`refactor: adopt shared kernel runtime`）
> **对照权威源**：`kernel-contract.md` §15（进程拓扑与包引用纪律）、
> `mod-registry-settings-organization.md` §12–§14（插件/mod 边界、单一 mod 家族、商业口径）、
> `workbench-product-architecture.md`（产品边界）、`ecosystem-repo-topology.md`（`@velaros-ai/*` 唯一权威源）。
> **结论怎么用**：本文只列「问题 / 证据 / 一句话处置」，不含实施方案。处置排期见文末 §7。

---

## 1. 总览

| 维度 | P0 | P1 | P2 | 一句话结论 |
| --- | --- | --- | --- | --- |
| 0. Desktop 侧文档漂移（额外） | 0 | 4 | 0 | 四份活文档还在按 flatten 前的形态描述 Workbench |
| 1. 包依赖对齐 | 1 | 1 | 4 | 源码层**全绿**，唯一硬伤在锁文件 |
| 2. UI 体系对齐 | 11 | 14 | 9 | **问题最集中的一维**：三件套零采用、主题机制双轨且级联反向 |
| 3. 产品口径对齐 | 0 | 0 | 1 | 零违规，但属**结构性不适用**（展示面还没实现） |
| 4. 构建健康 | 1 | 0 | 2 | 1 个红门，且它背后是一条**活的运行时缺陷** |
| 5. 与 Desktop 重复实现 | 3 | 1 | 1 | 文件头自述「照搬」「逐项同形」，是有意识复制 |

**最严重三条**（跨维度排序）：

1. ~~**[P0] 破坏性命令安全门本地分叉且已发散**~~ —— **已归并**（Workbench，见 §10）。
   1225 行 → 199 行组合层：通用判定回 `@velaros-ai/project/execution` 权威源，
   WB 特有的「IDE 工作区完整性」判定以叠加层保留，并用 4 组行为断言锁住。
2. **[P0] 聊天会话权威整个住在 renderer 的 localStorage** —— 复活了 §11 处决清单里已处决、
   且 Desktop 已被真机证伪的形态。**已做遏制级修复**（静默丢数据已止血 + 磁盘备份出口），
   **完整迁移仍未做**，见 §10 的 0.3 项。
3. ~~**[P0] `ContextBuilder` 调用签名漂移 → mod seam 在生产被静默丢弃**~~ —— **已修复**
   （Workbench `ab4e946`，单行）。`turn-context:assemble` 接缝恢复派发，六门全绿，CI 解红。
   §6 表中该行保留作案例记录；**§6 末尾的两条结构性盲区（`as never` 免疫、probe 不传 seams）仍未处置**。

> 上面按**功能与安全影响**排序。若按**对外产品观感**排序，第一位应是 §4 的 UI 体系
> —— 34 条问题里 11 条 P0，直接结果是「两个对外产品长得不像一家」。它不影响正确性，
> 但 Workbench 是对外第二产品，这一维的产品权重高于其条目严重度。

---

## 2. 维度 0 —— Desktop 侧文档漂移（巡检外发现，但交付物落在本仓故一并记账）

Workbench 已被 `3717b78`（dissolve packages into app source）+ `6f395c6`（flatten repository into
process layers）拍平成单体仓：仓根**没有 `apps/`、没有 `packages/`**，284 个 ts/tsx 全在
`src/{main,preload,renderer,shared}` 下；包名是 `velaros-workbench` 且 `private: true`，
**`@velaros-ai/workbench` 这个包已经不存在了**。以下活文档仍按旧形态描述：

| 严重度 | 问题 | 证据 | 处置 |
| --- | --- | --- | --- |
| P1 | 物理归属写的 `apps/workbench/**` 与 `packages/workbench/**` 两个目录都不存在 | `docs/workbench-product-architecture.md:25-26` | 改为 `../VelarOS-Workbench/src/**` 单体形态 |
| P1 | 同样引用 `../VelarOS-Workbench/apps/workbench` | `docs/kernel-contract.md:183` | 同上 |
| P1 | 给出的对照参考是死路径 | `docs/game-engine-phase1-blueprint.md:428`（真身已移到 `src/renderer/src/models/actions/workbenchCommentHandoff.ts`） | 修实路径 |
| P1 | 把 `@velaros-ai/workbench` 当成实际存在的包 | `docs/engineering.md:95` | 改为「Workbench 是单体应用仓，不发布产品包」 |

`docs/component-harvest-map.md` 也有大量旧路径，但它 `:26-27` 自带考古声明，**判为已知历史语境，不计**。

**结构性根因**：`velaros/workbench-product-boundary` 门
（`packages/arch-guard-velaros/src/checks/architecture/workbenchProductBoundary.ts:61`）只巡 Desktop 自己的树。
**Desktop 侧没有任何机械门能看见 Workbench 仓** —— 这就是「没对齐也没人报警」的原因。

---

## 3. 维度 1 —— 包依赖对齐

**源码层实际是全绿的**，与「估计还有一堆没对齐」的预期相反：

- 死路径（`VelarOS-Kernel` / `-Capabilities` / `-Memory` / `-Model` / `-UI`）、`importSibling`、
  `HostBridge` —— **全仓零命中**。`scripts/dev/link-local-packages.mjs:7` 正确指向 Platform。
- 49 条 `@velaros-ai/*` subpath 说明符 **100% 命中真实 `exports`**；无 `kernel/client`、无 `dist/`/`src/` 深路径。
- `src/main/index.ts:8-9` 直接组合 `@velaros-ai/kernel/runtime` 的公共 `Kernel`，只引用版本常量不复制数字
  —— §15.6 铁律实际是遵守的。
- `@velaros-ai/ui` 零 vendoring、零 token 重定义。`node_modules/@velaros-ai/` 下 8 个包全是指向 Platform 的软链，版本逐一相等。

| 严重度 | 问题 | 证据 | 处置 |
| --- | --- | --- | --- |
| P0 | `bun.lock` 把 8 个 `@velaros-ai` 依赖固化成 bun 全局 `link:` 协议而非 registry tarball；CI/release 三处 `--frozen-lockfile` 在无 Platform checkout 的机器上解析不出来 —— 构建不可复现 | `bun.lock:420-434`；`.github/workflows/ci.yml:29`、`release.yml:36,86,171` | 发包后用 `refresh-private-lock-self-hosted` 重生成 registry 锁（WB 自己 `docs/agent-mod-trunk.md:118` 已挂账） |
| P1 | 唯一能识破上条的校验器没挂进 `check` 链，导致本地全绿、CI 必红 | `scripts/refreshPrivatePackageLock.mjs`（未出现在 `package.json` 的 `check` 中） | 挂进 `check:boundaries` 之后 |

P2 四条为清洁度（`.npmrc` 路由说明、版本范围写法等），不单列。

---

## 4. 维度 2 —— UI 体系对齐

**34 条（P0 11 / P1 14 / P2 9），是五维里问题最集中的一维。**

### 4.0 先记「正确的样子」（后续处置要引用）

设置页三件套住在 Platform `packages/ui/src/product/layout/Settings.tsx`，
经 `@velaros-ai/ui/product/layout/Settings` 导出：

- `SettingsSection`（`:22`，`title/description/titleAddon`）→ `SettingsCard`（`:44`，**无边框无阴影**，
  底 `--surface-settings-card`，圆角 `--ui-radius-panel`，行间用兑淡到 45% 的 `--border` 做分隔线，**刻意不加描边**）
  → `SettingsRow`（`:86`，`title/description/action/control`）。
- **`SettingsControlWidth` 五档**（`:77`）= `auto`（默认，控件用固有宽度）/ `sm`=148px / `md`=264px /
  `lg`=420px / `block`（掉到标题下整宽）。**宽度落在槽上**（`product.css:1002-1004,1111-1119`），
  行网格 `minmax(0,1fr) fit-content(50%)`（`:1035`），960px 断点塌单列。
  判决原文：这套**取代了「所有控件一律 212px」的一刀切**；同卡内输入类控件必须同档，档由卡内最长值决定。
- `SettingsStatus`（`:127`）`tone: neutral|info|success|warning|danger`，映射既有 `--status-*`，**不自造颜色**。

Token 体系 = `packages/ui/src/styles/tokens/`，导入序 foundation → theme-light → theme-dark → seed-presets；
暗色选择器是 **`[data-theme='dark']`**；品牌只有两个手设种子 `--velar-primary: #333366` / `--velar-accent`，
其余全部 color-mix 派生，换肤走 `data-velar-preset`。
Desktop 基线：全部 `SettingsSection > SettingsCard > SettingsRow`，显式 `control=` 用了 11 次 `md` + 1 次 `block`。

### 4.1 三件套零采用（P0×3 / P1×2）

| 严重度 | 问题 | 证据 | 处置 |
| --- | --- | --- | --- |
| P0 | WB **零处**引用 `@velaros-ai/ui/product/layout/Settings`，整个设置界面手写一套 | `src/renderer/src/components/settings/WorkbenchSettingsDialog.tsx:113`（本地 `SettingRow`，无 `control`/`action` prop）；全仓 18 条 ui 导入路径中无 product/layout | 七个面板改用三件套，删本地 `SettingRow` |
| P0 | 无 `SettingsCard` 概念：用「逐行 border-bottom 列表」而非无边框浅灰卡 | `src/renderer/src/styles/14-settings.module.css:160` vs Platform `product.css:979-1016` | 用 `SettingsCard` 包住每组行，分隔线交给卡的 `::after` |
| P0 | 无 `SettingsSection`：分区标题/描述被塞进左侧导航副标题，正文区没有分区标题层级 | `WorkbenchSettingsDialog.tsx:183-221` + `14-settings.module.css:119`（10.5px 导航描述） | 正文补 `SettingsSection title/description` |
| P1 | `SettingsStatus` 被 `WorkbenchSettingsPill` 复刻，tone 只有 3 档，缺 `info`/`danger`，且自带 1px 描边（Platform 版无描边） | `WorkbenchSettingsDialog.tsx:137-149,665-669`；`14-settings.module.css:525-549` | 删 Pill 改 `SettingsStatus`，`rejected` 走 `danger` |
| P1 | 设置外壳未用 ui 已有的 `SettingsPanelDialog`，手搓 `role="dialog"` + 自写 overlay/Escape | `WorkbenchSettingsDialog.tsx:846-905`；overlay 散在 `13-quickopen.module.css:96` 与 `15-overrides.module.css:227` | 统一到 `SettingsPanelDialog size="wide"` |

### 4.2 一刀切控件宽度 —— **复刻了刚被废除的错误**（P0×2 / P1×1 / P2×2）

| 严重度 | 问题 | 证据 | 处置 |
| --- | --- | --- | --- |
| P0 | 后代选择器把 260px 套到 `input`/`select-trigger`/`text-select`，**正是 Platform `Settings.tsx:58-76` 注释里点名的错误**（Select 的 `fit-content` 被撑满、数字框和文本框一样长） | `14-settings.module.css:193-197`（`width: min(100%, 260px)`） | 删掉，改由行上声明 `control="sm\|md\|lg"` |
| P0 | 控件列恒定占宽，Switch（44px）也撑出 180px 空档 | `14-settings.module.css:156`（`minmax(180px, 45%)`）vs Platform `product.css:1035`（`fit-content(50%)`） | 随 `SettingsRow` 一并替换 |
| P1 | SSH key path（长路径）与语言 Select 共用同一个 260px，长值截断、短值虚胖 | `WorkbenchSettingsDialog.tsx:798-812` | 路径给 `lg`，Select/Switch 留 `auto` |
| P2 | range 控件另写一份 260px 常量 | `14-settings.module.css:361` | 行上声明 `control="md"`，槽宽只留一个说法 |
| P2 | 内容区最大宽 880px 与 Desktop 设置页读宽不一致 | `14-settings.module.css:148-151` | 跟随 Desktop 或提为共享令牌 |

### 4.3 颜色字面量（P0×2 / P1×2 / P2×2）

WB CSS 共 **299 处**颜色字面量，top：`01-shell.module.css` 183、`11-editor-tooltips` 44、`09-editor` 29、
`14-settings` 20。TS/TSX 另有 165 处，**全部**在 `models/editor/workbenchCodeMirror*.ts`。

> **判准，别误伤**：语法高亮/编辑器主题自身的调色板（那 165 处、`11-editor-tooltips` 的 44 处、
> `09-editor.module.css:464-477`、`14-settings.module.css:316-344` 的 VS Code 主题预览色块）
> **不算问题** —— 令牌层是它们的合法住所。下列只列真正该 token 化的。

| 严重度 | 问题 | 证据 | 处置 |
| --- | --- | --- | --- |
| P0 | **品牌主色在 WB 不存在**：硬编码成 VS Code 蓝，且 `--primary` 被覆盖成墨色，`--velar-primary`(#333366) 全仓无人消费 | `01-shell.module.css:422-423`（`--workbench-theme-color: #2563eb`）、`:511` | 默认档改派生自 `--velar-primary` |
| P0 | 8 个 accent 预设里 3 个写死 hex、8 个全部写死 rgb 三元组，与 `--status-*` 脱钩（改令牌不会跟着变） | `01-shell.module.css:705-744` | rgb 三元组改引 `--status-*-rgb` |
| P1 | 覆盖 ui 包 Button 内部令牌塞进写死深色渐变，暗色主题下不跟 | `08-files.module.css:764,771,777,783` | 走 Button variant 或语义令牌 |
| P1 | 装饰性渐变/发光写死紫青字面量 | `01-shell.module.css:230,293` | 改 `--status-violet` / `--status-teal` |
| P2 | 语义色写死 amber/blue 而非 `--status-*` | `04-insight-chat.module.css:126-128`；`09-editor.module.css:460-461,1254,1273-1275` | 接 `--status-amber` / `--status-blue-rgb` |
| P2 | UI 面写死纯白，暗色下闪白 | `09-editor.module.css:66`；`03-layout.module.css:195,202`；`12-actions-terminal.module.css:208` 的白色 fallback | 改 `--card` / 去掉白 fallback |

### 4.4 Token 同名反向覆盖（P0×1 / P1×5 / P2×4）

WB 声明 **164** 个 CSS 自定义属性（Platform 共 240），其中 **74 个与 Platform 同名**。
**关键判断：这不是「近义重复」，是同名反向覆盖** —— Platform 是 `--workbench-* ← 语义令牌`
（`theme-light.css:246-274`），WB 把箭头掉了个头，先重定义 `--workbench-*`，
再让 `--background/--foreground/--card/--border/--primary/--muted/…` 全部反过来派生自 `--workbench-*`
（`01-shell.module.css:496-553`，52 条反向映射）。**后果：上游改令牌传导不到 WB。**

| 严重度 | 问题 | 证据 | 处置 |
| --- | --- | --- | --- |
| P0 | `--primary` / `--primary-rgb` 被覆盖成墨色，品牌色消失 | `01-shell.module.css:511-512` vs `theme-light.css:39-40` | 保留品牌 primary，chrome 中性化另开 `--workbench-*` 别名 |
| P1 | `--workbench-bg/surface/surface-muted/toolbar/control-bg/border/border-soft/hover` 八枚整组重声明 | `01-shell.module.css:414-421` vs `theme-light.css:246-253` | 只在主题分支覆盖，基础档删掉 |
| P1 | `--workbench-active/focus/selection-*/tab-accent-line` 九枚重声明**且值与 Platform 不同**（Platform 走 `--status-blue`，WB 走 `--workbench-theme-color`） | `01-shell.module.css:424-432,465-467` vs `theme-light.css:254-269` | 统一来源 |
| P1 | `--workbench-text/-muted` 从语义令牌改成 `oklch()` 裸值 | `01-shell.module.css:431-432` vs `theme-light.css:259-260` | 回接 `--foreground/--muted-foreground` |
| P1 | `--workbench-radius-*` 在 density 分支重定义为裸 px，脱离 `--ui-radius-*` | `01-shell.module.css:746-756` | 回接 |
| P1 | **文件类型色两套并存且值不同**：ui 已有权威色表且 WB import 了 9 次，却另起 `--workbench-file-*` 27 枚 ×2 主题（js `#c9b134` vs `#b8920a`；jsx `#61dafb` vs `#42a5d6`；shell `#89e051` vs `#6aab73`；c `#555555` vs `#6e7681`） | `01-shell.module.css:435-463,637-665` vs Platform `packages/ui/src/utils/filePresentation.ts:82-120` | 删 WB 那套，或把色表提到 Platform 单源发布 |
| P2 | `--control-themed-*` 四枚重定向（`09-editor.module.css:1337-1344` 又覆盖一次） | `01-shell.module.css:516-519` | 收单源 |
| P2 | `--dt-*` 七枚整组重定向 | `01-shell.module.css:544-550` | 收单源 |
| P2 | `--surface-settings-card` 等三枚被重算 —— 讽刺的是 WB 定义了它却从不渲染 settings card | `01-shell.module.css:534-536` vs `theme-light.css:241` | 随 §4.1 一并消 |
| P2 | `--font-mono`/`--color-white`/`--shadow-lg` 在入口重声明，注释理由「独立应用不装 Tailwind」**已过期**（`main.tsx:13` 已 import design-tokens，foundation 是其第一条 @import） | `src/renderer/src/index.css:6-13` vs `packages/ui/src/styles/tokens/foundation.css:32-58` | 删整段 |

### 4.5 复刻 ui 包组件（P1×4 / P2×2）

| 严重度 | 问题 | 证据 | 处置 |
| --- | --- | --- | --- |
| P1 | 右键菜单自写一套（定位/翻转/键盘导航/滚轮拦截全手搓），且 WB 别处已在用 `BusinessCascadingMenu` | `src/renderer/src/components/chrome/WorkbenchContextMenu.tsx:34-` vs Platform `packages/ui/src/primitives/overlays/CascadingMenu.tsx:135` | 迁到 `CascadingMenu` |
| P1 | Git 分支切换用原生 `<select>`，同文件旁边就是 ui 的 `Input`/`Button` | `src/renderer/src/components/git/WorkbenchGitToolPanel.tsx:239` | 换 ui `Select` |
| P1 | `WorkbenchSettingsPill` 复刻 `SettingsStatus`（同 §4.1） | `WorkbenchSettingsDialog.tsx:137` | 同上 |
| P1 | **toast 是 ui 包的缺口而非 WB 的复刻** —— `@velaros-ai/ui` 不提供 toast，于是两产品各写一份 sonner 包装、六动词 API 同形却不同源，通知长相不一致 | WB `src/renderer/src/runtime/workbenchMessageHost.tsx:1-70`（裸 Toaster 无样式层）vs Desktop `apps/desktop/src/renderer/src/contexts/GlobalMessageContext.tsx:18` + `globalMessageToasterLayout.ts` + `styles/contexts/GlobalMessage.css`（有去重/位置解析/样式） | **把 toast 提进 `@velaros-ai/ui`**（这条是 Platform 的活，不是 WB 的） |
| P2 | 设置 dialog 外壳复刻（同 §4.1 末条） | — | — |
| P2 | 快捷键捕获按钮/主题色块/导航项用原生 `<button>`（全仓 32 处）、range 滑块同理 | `WorkbenchSettingsDialog.tsx:381,595,878` | **ui 确无对位组件，不算复刻**；仅失去统一 focus/disabled 语义，可选补 |

### 4.6 主题机制双轨（P0×1 / P1×2 / P2×1）

| 严重度 | 问题 | 证据 | 处置 |
| --- | --- | --- | --- |
| P0 | **两套不相干的主题机制**：Platform 走 `[data-theme='dark']` + `data-velar-preset`；WB 走 `data-workbench-theme` + `data-velar-theme-scope`，全仓**零处**设置 `data-theme`。后果：`theme-dark.css` 虽被 `main.tsx:13` 加载却**永远不生效**，WB 暗色靠逐条推翻浅色令牌实现（约 60 条） | `src/renderer/src/StandaloneWorkbenchPagePresentation.tsx:101-102`；`components/embedded/WorkbenchEmbeddedKernel.tsx:80`；`01-shell.module.css:592-706` | WB 主题降级为「chrome 皮肤」，暗/浅仍由 `data-theme` 驱动 Platform 主题层，两者**叠加而非互斥** |
| P1 | 级联方向相反导致上游改令牌不传导（同 §4.4 根因） | `theme-light.css:246-274` vs `01-shell.module.css:496-553` | 定单一方向，另一份删掉 |
| P1 | 暗色下 `--primary-rgb` 需手工回填才不塌黑 —— 反向级联的直接症状（文件里 `:604-611` 有整段注释在解释这个 bug） | `01-shell.module.css:612` | 随上条根治 |
| P2 | `color-scheme` 只在暗色分支设 `dark`，根部写死 `light`，切主题瞬间原生滚动条/表单会闪 | `01-shell.module.css:670`；`index.css:2` | 跟随主题设置 |

---

## 5. 维度 3 —— 产品口径对齐

**六组全部零问题**：付费商业 0 / 官方社区分类 0 / 技能与 Agent 独立面板 0 / 「哈基米」残留 0 /
卸载清数据 0 / 文档口径 0。

**但结论必须写准：这是「结构性不适用」，不是「已对齐」。** 根因是那些展示面在 WB 里还没实现：

- 没有 mod 市场 UI。设置页「模组」面板（`src/renderer/src/components/settings/WorkbenchSettingsDialog.tsx:665-800`）
  只展示 modId/version/status/absentAxes/诊断，**无 official/community 分区、无 trust 徽章**，且是只读的
  （连启停控件都还没做，自然谈不上「卸载并清除数据」）。
- `find src -iname '*skill*' -o -iname '*subagent*' -o -iname '*customagent*'` **零命中** ——
  不存在独立技能/Agent 面板文件。`docs/agent-mod-trunk.md:86` 把 `skills`/`subAgentTypes` 明确记为
  **mod 贡献轴**，正是 §13 要求的正确模型。
- WB 不含桌宠功能，`哈基米/hajimi/桌宠/CloakBrowser` 全仓零命中。

| 严重度 | 问题 | 证据 | 处置 |
| --- | --- | --- | --- |
| P2 | 「远端插件市场」/「规划中」两个 i18n key 已定义但**零引用**（死 key），且措辞早于 §14「API 暂未开放」口径 | `src/renderer/src/i18n/messages/zh-CN.ts:674-675`、`en-US.ts:684-685` | 删除；将来真做市场入口时按 §14 口径重写 |

**必须挂账**：一旦 WB 补齐 mod 市场 / 启停 UI / 引入 pet 概念，要按 §12–§14 同一份口径**重新复查一次**。
本次的"零问题"不构成未来的豁免。

> 判为合规、**不要误伤**：`agentModRuntimeProbe.ts:29` 的 `trust: 'bundled-official'` 与
> `WorkbenchAgentModRuntime.ts:61-62` 的 `allowedTrustLevels` 是**后端 fail-closed 加载门控**，
> 不落地任何 UI 文案，符合 §14「签名态是安全事实不是品牌标签」。

---

## 6. 维度 4 —— 构建健康

门链实跑结果（巡检结束时 `git status --porcelain` 为空，工作树干净）：

| 步骤 | 退出码 | 红项 | 结论 |
| --- | --- | --- | --- |
| `check:boundaries` | 0 | 0 | 通过 |
| `typecheck` | **2** | **1**（TS2554） | **唯一红项** |
| `lint` | 0 | 0 error / 0 warning | 干净 |
| `test` | 0 | 45 pass / 0 fail（9 文件） | 全绿 |
| `build` | 0 | 0 | 全绿 |
| `probe:{watch,git,terminal,agent-mods,kernel-host}` | 0 | 0 | 108 assertions，**全部 headless 不需真机** |

CI（`.github/workflows/ci.yml`）在 PR 与 push main 上跑**完整 `bun run check`**，macos-14/windows/ubuntu
三矩阵，**与本地链零差异**（不像 Desktop 有裁剪过的 PR 门）。因此这 1 个错误当前让三 OS CI 全红并卡死
release 的 prepare job。

| 严重度 | 档 | 问题 | 证据 | 处置 |
| --- | --- | --- | --- | --- |
| P0 | B（依赖漂移） | `ContextBuilder` 构造签名已从 `(registry, identity?, seams)` 收成两参 `(registry, seams)`，WB 仍按旧三参调用 | WB `src/main/agent/WorkbenchAgentExecutionStack.ts:89`；Platform 真身 `packages/agent/src/agent/ContextBuilder.ts:252` | 删掉中间的 `undefined` |
| P0 | B | **同一处是活的运行时缺陷**：多传的 `undefined` 正落在 `seams` 位触发默认 `null`，真 seams 被塞进不存在的第三参 —— `turn-context:assemble` 接缝从未触发 | 产物 `out/main/index.js:122` 保留同形；生产接线 `src/main/index.ts:145-148` 确实传了真 seams | 同一处修法，但按**运行时缺陷**记账 |
| P2 | A | `typecheck` 不覆盖 `tests/` 与 `scripts/` | `tsconfig.json` include 只有 `src/**` | 扩 include 或加第二 tsconfig |
| P2 | A | `scripts/**` 被 eslint 整目录忽略，而门本身与发布逻辑就住那里 | `eslint.config.mjs:199` | 解除忽略 |

**两点巡检自身的精确化**（比初判更收敛，写下来免得后人重复走弯路）：

1. WB 有**两个** seams 注入点，只坏了一个。`SoloStreamLoop`
   （`WorkbenchAgentExecutionStack.ts:176-184`）传 8 个位置参数，与平台 `SoloLoop.ts:392-419` 的 8 参签名
   逐位对上，`seams` 落第 8 位 —— **正确**，`tool-call:before` / `tool-result:after` 确实在跑。
   坏的只有 `ContextBuilder` 那一个。
2. **为什么只有一处红出来**：SoloStreamLoop 那个调用点挂了 5 个 `as never` 断言
   （全仓 12 处 `as never`，8 处集中在这一个文件）。ContextBuilder 那处没有 cast 才红了出来；
   若哪天 SoloLoop 签名也漂，那些 `as never` 会完整吞掉它。**同类漂移一处被抓、一处天然免疫** ——
   这是比单个 TS2554 更值得记的结构性盲区。
3. `probe:kernel-host` 之所以全绿，是因为它在 `src/main/kernel/kernelHostProbe.ts:94,172` 构造执行栈时
   **不传 seams**，系统性绕开了这条路径。探针覆盖面需要补这一格。

**`check:boundaries` 覆盖面**（`scripts/checkProductBoundaries.mjs`）：纯正则扫 `src/**`，锁五件事 ——
禁止导入名单、四层进程边界、`src/main/**` 不许自建 KernelHost/KernelRuntime、从 `@velaros-ai/core` 具名
导入产品契约即红、目录形状（仓根不许有 `packages/`/`apps/`）。**窄在**：只做字符串匹配，不看类型、
不看调用签名、不跨包验证 —— 本次那条 B 类漂移它天然看不见。

**tests 现状**：9 文件 45 case，性质是**第二层架构/契约门而非产品测试层**
（边界断言、发布清单与 workflow 形状校验为主，仅 3 个文件跑真运行时）。**没有覆盖 Agent 执行栈的行为测试**
—— 这正是那条 seams 缺陷能一路绿到 build 的原因。

---

## 7. 维度 5 —— 与 Desktop 的重复实现（top 5）

三处 P0 **不是"看起来像"**：WB 的文件头自述「照搬 desktop…保形零改动」「与 Desktop 的
`DesktopAgentModPackStore` 逐项同形」，属有意识复制。

| 严重度 | 问题 | WB 实现 | 权威位 | 处置 |
| --- | --- | --- | --- | --- |
| P0 | **破坏性命令安全门本地分叉且已发散**：WB 1225 行零 import，Platform 权威源 164 行，Desktop 已消费 Platform。两产品跑着两套不同的危险命令判定规则 | `src/main/workspace/CommandExecutionPolicy.ts:1-1225`（+ `CommandParsingHelper.ts`） | Platform `packages/project/src/command-execution-policy.ts`；Desktop 消费点 `apps/desktop/src/main/workspace/storage/commands/Helpers.ts:10` | WB 多出的规则先**反向并入 Platform**，再删本地文件改 `import @velaros-ai/project/execution` |
| P0 | **聊天会话权威第三份，且零消费 `@velaros-ai/ui/conversation`**：模块级 `Map` + localStorage 即唯一真相，主进程零参与 | `src/renderer/src/runtime/standaloneWorkbenchChatAdapter.tsx:19-27,39,60-77,106-127`；渲染面 `:328-340` 手写 `<article>/<p>`，工具卡/markdown/流式全丢 | Platform `packages/ui/src/conversation/**`（Desktop 在 75 个文件里 import，**WB 0 次**） | 会话快照契约收进 Platform；聊天面改挂 `@velaros-ai/ui/conversation`；localStorage 退成 persistence adapter |
| P0 | **mod pack 清单/启停/安装三份实现**，字段集逐项相同，各自持久化 | `src/main/kernel/WorkbenchAgentModPackStore.ts:26-42`（自述「逐项同形」于 `:21-22`）+ `WorkbenchModService.ts` | Platform `packages/kernel/src/serve/daemon/mod-store.ts:18-39`；Desktop `apps/desktop/src/main/storage/kernel/AgentModPackStore.ts:94-119` | 把 `KernelModStore` 从 `kernel/serve/daemon` 提到可复用 subpath，两宿主只注入各自 `dataRoot` |
| P1 | **项目文件访问簇整簇照搬**（8 个自述照搬文件），而 Desktop 早已改吃 `@velaros-ai/project`；唯一实质差异就是 WB 把已收口的 **root 越界防线**又叉回本地 | `src/main/workspace/{PathResolver,FileEntries,TextFile,CommandRunner,CommandHelper,FileOperations,GitNewFileTracker,Parts}.ts`；关键佐证 `PathContainmentHelper.ts`（68 行本地副本） | Platform `packages/project/src/path-containment.ts`；Desktop `PathResolver.ts:9-11` 已 import | 先删 `PathContainmentHelper.ts` 改 import Platform（安全防线优先），其余按 Desktop 已走路径逐个换 |
| P2 | **第二条工具注册面**：`SoloStreamLoop` 的 registry 是鸭子类型端口，两宿主各实现一份，契约漂移无门可拦 | `src/main/agent/WorkbenchAgentToolRegistry.ts:31-148` | **Platform 尚无** —— `@velaros-ai/agent` 不导出 ToolRegistry，消费端只按结构类型吃 | 在 `@velaros-ai/agent` 显式化端口（导出 `ToolRegistryPort` + 默认实现），WB 先吃默认实现 |

> **明确排除的误报**（考察过、判为合法各写一遍，勿重复踩）：各类 `*Ipc.ts` 通道接线；
> `language/**`、`terminal/**`、`git/**` 与 renderer 编辑器组件（product-architecture 判定的 WB 独有 IDE 能力）；
> `WorkbenchKernelPermissionPolicy.ts`（41 行，只把 Platform ApprovalPort 接到宿主，无本地策略状态机）；
> 模型 provider/计价（WB 零本地实现，全走 `@velaros-ai/model/node`，干净）；
> `WorkbenchAgentExecutionStack.ts` 本身（是宿主装配，不是第二个上下文装配器）；
> `localStorageJsonStore.ts` 与 sonner toast 门面（宿主级琐碎胶水）。

---

## 8. 判为合规、不要误伤的三件事

巡检中最容易被后来者错判成问题的三处，显式登记：

1. **8 根贡献轴未接线**（`docs/agent-mod-trunk.md:86`）—— **合规**。§15.2 明确写了「轴无落点 → 该轴缺席、
   mod 以 partial 态激活」，逐轴记 `workbench.mod.axis-unrouted` 诊断正是判决要求的形状。这是欠账，不是违规。
2. **`velaros.model` / `velaros.browser` 不注册** —— **合规**。§15.7 裁决二的 partial activation 语义就是
   「没装就没有」。（唯一措辞瑕疵：README 写作「consumers degrade」，而判决原话是「不是残废降级」，建议改词。）
3. **`workbenchProjectSessionModel.ts` 的 localStorage** —— **合规**。它存的是展开路径/打开 tab/光标位置
   这类 UI 会话态，是 renderer 本地状态的正当用途；**与 §7 那条会话权威 P0 是两回事**，别一起改。

---

## 9. 处置排序建议

1. **先修红门**（一处两行）：`WorkbenchAgentExecutionStack.ts:89` 删掉中间的 `undefined`，
   同时消掉 CI 全红与 seam 静默丢弃。补一格「传 seams 的」probe 断言防回归。
2. **再收安全门**：`PathContainmentHelper` 与 `CommandExecutionPolicy` 两条越界/破坏性防线回 Platform
   （前者简单、后者需先反向并入 WB 超集规则）。
3. **然后是锁文件**：Platform 发包后重生成 registry 锁，并把校验器挂进 `check`。
4. **UI 体系分两步走**（§4，34 条，按投入产出排）：
   - **第一步（性价比最高）**：设置页七个面板换三件套 + 删掉 260px 一刀切（§4.1/§4.2，5 个 P0）。
     这是一次改动就能让「两个产品长得像一家」的那一屏。
   - **第二步（根治）**：主题机制并轨 + 令牌级联反向（§4.4/§4.6）。这两条是同一个根因，
     必须一起做 —— 只改其一会留下更难查的半吊子状态。品牌主色（`--velar-primary` 全仓无人消费）随之复活。
   - 文件类型色两套并存、toast 缺口两条**是 Platform 的活**（色表上收、toast 进 ui 包），不要在 WB 里修。
5. **再谈会话权威与 ui/conversation**：这条最重但也最有产品收益（工具卡/markdown/流式一次到位），
   建议与 Platform 侧「会话快照契约上收」一并排期；与第 4 步第二阶段有重叠，可合批。
6. **文档漂移**（维度 0 四条）随手改，成本近零。
7. **待补机械门**：Desktop 侧目前没有任何门能看见 Workbench；跨仓契约门缺位是本次所有漂移的共同温床。
   最低成本的一格：把「WB 是否 import `@velaros-ai/ui/product/layout/Settings`」「WB 是否出现
   `@velaros-ai/project` 已提供的同名符号」做成 Platform 侧的跨仓 lint。

---

## 10. 巡检后的处置记录（2026-08-07）

本节记录巡检**之后**实际落地的修复，使本文可继续当排查清单用。未列入的条目一律仍未处置。

### 已完成

| 条目 | 处置 | 门 |
| --- | --- | --- |
| §6 P0 `ContextBuilder` 签名漂移 | 删掉多传的 `undefined`（Workbench `ab4e946`） | 六门全绿 |
| §7 P0 破坏性命令安全门分叉 | 1225 → 199 行组合层；通用判定回 `@velaros-ai/project/execution`，WB 特有判定叠加保留 | 新增 `tests/command-execution-policy.test.ts` 四组断言 |
| §6 结构性盲区「`as never` 免疫」 | SoloStreamLoop 调用点 5 个一刀切断言 → 1 个带书面理由的窄断言 | typecheck 真校验 |
| §6 结构性盲区「probe 不传 seams」 | `probe:kernel-host` 加段⑤ 回归门，锁住 seams 落在 `ContextBuilder` 第 2 位 | 27 断言 |
| §7 P0 会话权威（**部分**） | 遏制级：写失败不再 `catch {}` 吞（日志 + 用户可见提示），新增 `<dataRoot>/chat-history-backups/` 磁盘备份出口 | 六门全绿 |

**归并时判定的发散点**（留档，免得后人重走）：
- **保留为真需求**：改写 Git 工作区/HEAD 的 9 个子命令 + `git push --force` + `gh pr checkout`
  （IDE 语境：会覆盖未保存缓冲区、把分支从用户脚下换掉）；`rm -r -f` 分开写
  （平台正则要求 `r`/`f` 同 token，漏网）；`chmod 777`/`a+w`（平台只覆盖 `chmod -R`）；
  绝对路径写操作（命令路径上唯一的工作区逃逸护栏）；`halt`/`poweroff`；macOS `diskutil erase`；
  4 个平台未覆盖的 PowerShell 磁盘 cmdlet。
- **判为腐化删除**：Windows 递归强删（平台 `\/[fsq]\b` 单命中 `/s` 即触发，**比 WB 更宽**）；
  与平台重复的 `sudo`/`shutdown`/`reboot`/`mkfs`/`diskpart`/`reg delete`/`bcdedit` 等；
  整套只读性检测机器（约 900 行，**8 个导出零消费**）；`CommandParsingHelper` 随之变死的 3 个导出。

**`as never` 拆解时挖出的真缺陷**（原本被断言遮住）：工具 schema 不是判别联合、
`isConcurrencySafe` 参数为 `never`、`listCategories` 返回值缺 `enabled` 且分类类型不对。

**顺带证伪的一条注释**：`kernelHostProbe` 段③ 原写「提示词构建都真跑过了」是**过度声明**——
模型 provider 解析发生在提示词组装之前，探针实测 seam 桩一次都没被问到。注释已改实。

### 0.3 项（明确挂账，不在本轮做）

1. **会话权威完整迁移**：主进程持有权威 + renderer 退回投影。当前只做了遏制层——
   `standaloneWorkbenchChatAdapter` 的模块级 `Map` + localStorage 仍是唯一真相，
   磁盘备份是单向兜底、不回读。判据：第一阶段战略是尽快出稳定版，而完整迁移要动
   Kernel 事件桥与执行流，风险大于收益；建议与 Platform 侧「会话快照契约上收」合批。
2. **`@velaros-ai/agent` 未导出 `ToolSchemaResult`/分类元数据**：导致 WB 侧留了两处结构镜像与
   收窄断言。上游导出后即可删。
3. **平台 `RunContext` 与 `SoloLoopToolContext` 的 `sessionId` 可选性不一致**：平台自己的
   `RunContext` 不满足自己的 `SoloLoopRunContext<SoloLoopToolContext>`，且 `RunContext` 非泛型类，
   宿主侧无法收窄——这是 §10 唯一保留断言的根因。**属 Platform 待修**。
4. **探针跨不过模型边界**：桩 provider 在提示词组装前就失败，因此提示词构建缺端到端覆盖。
5. §3 P0 锁文件、§4 UI 体系 34 条、§7 其余 4 条重复实现：**一条未动**。
