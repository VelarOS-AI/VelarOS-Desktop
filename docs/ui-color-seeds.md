# 双色种子色彩体系（`@velaros-ai/ui`）

本文档记录 kernel-contract §12.9「组件形态封闭 · 双色种子体系」在 `@velaros-ai/ui` 的落地：全产品
颜色只有**两个可配置种子**，其余颜色从种子派生为语义令牌，组件只引语义令牌、禁裸色值。给出种子/
派生令牌表、官方预置组合、用户配置接口形状（改文件即生效，对齐
[model-assignment-config.md](./model-assignment-config.md) 的机制），以及守卫说明。

> 包位置提醒：`@velaros-ai/ui` 住 **VelarOS-Platform 单仓**（`../VelarOS-Platform/packages/ui`）；
> 下文 `packages/ui/**` 路径指该仓内结构，本仓 `packages/` 下不含其源码。

## 一句话政策

- **两个种子**：`--velar-primary`（主题色）+ `--velar-accent`（副色）是仅有的两个手设品牌色值。
- **其余全派生**：品牌相关令牌（`--primary` / `--accent` / `--control-*` / `--shell-*` /
  `--memory-accent-*` / `--status-blue-*` 等）从双种子经 `color-mix` / `rgba(var(--…-rgb))` 派生。
- **换两个色，全产品跟着走**：切换预置或改种子值，全产品品牌色一致联动。
- **中性与状态固定**：中性墨色（`--background` / `--foreground` / `--border` …）与语义状态调色板
  （`--status-green/red/amber/…`）是固定语义令牌，**刻意不随品牌种子走**——改品牌色不应给所有表面
  染色，也不应让「危险红」变成品牌色相。这两族因此不在「两个可配置种子」之列。
- **组件禁裸色值**：组件层（`packages/ui/src/styles/components/**` + 组件源码内联样式）只引语义令牌，
  裸 hex/rgb/hsl 的唯一合法住所是令牌层（`packages/ui/src/styles/tokens/**`）。arch-guard
  `velaros/ui-color-literal-closure` 执法，存量入 baseline 冻结、新增即红。

## 种子与派生令牌

| 层            | 令牌                                                              | 说明                                            |
| ------------- | ---------------------------------------------------------------- | ----------------------------------------------- |
| 种子（可配置） | `--velar-primary` / `--velar-primary-rgb`                        | 主题色（hex + 配套 rgb 三元组）                 |
| 种子（可配置） | `--velar-accent` / `--velar-accent-rgb`                          | 副色（默认预置 = 主题色，故视觉与单色现状等价） |
| 主色派生       | `--primary` / `--primary-rgb` / `--ring` / `--accent`            | `= var(--velar-primary…)` 或其 `color-mix` 派生 |
| 主色派生       | `--control-*` / `--shell-sidebar-*` / `--chrome-rail-*`          | `color-mix(in srgb, var(--primary) N%, …)`      |
| 主色派生       | `--status-blue-*` / `--chat-user-bubble-bg`                      | 主题种子驱动的信息色/气泡                       |
| 副色派生       | `--memory-accent-rgb` / `--memory-accent-contrast-rgb`           | `= var(--velar-accent-rgb)`（记忆图谱等二级强调）|
| 固定中性       | `--background*` / `--foreground*` / `--border*` / `--muted*`     | 中性墨色，不随种子                              |
| 固定状态       | `--status-green/red/amber/violet/slate/teal/emerald(-soft)`      | 语义状态调色板，不随种子                        |

令牌权威源：`packages/ui/src/styles/tokens/theme-light.css`。暗色主题
（`theme-dark.css`）当前为占位，未来实现时同样只在种子层与固定语义层落值。

## 官方预置组合（preset）

每个 preset = 两个种子值 + 一个名字，定义在
`packages/ui/src/styles/tokens/seed-presets.css`。通过在文档根节点设置
`data-velar-preset="<name>"` 激活；不设置时走 `:root` 默认（= `velar-indigo`，单色）。

| 名字            | 主题色 `--velar-primary` | 副色 `--velar-accent` |
| --------------- | ------------------------ | --------------------- |
| `velar-indigo`  | `#333366`                | `#333366`（单色）     |
| `graphite-blue` | `#2f3540`                | `#3b82f6`             |
| `forest-amber`  | `#2f4a3a`                | `#d97706`             |
| `plum-rose`     | `#4a2f52`                | `#db2777`             |
| `slate-teal`    | `#334155`                | `#0f766e`             |

## 用户配置接口形状（改文件即生效）

> 本批只固化**接口形状**；设置 UI 与运行时装载器是后续批次。当前可用的换肤机制是上面的
> `data-velar-preset` 属性（官方 preset）。

自定义种子对齐 model-assignment-config 的「改数据根 config 文件即生效、无需重新构建」模式。计划的
配置面是数据根的 `ui-color-seeds.json`，顶层形状：

```jsonc
{
  // 二选一：引用官方 preset 名，或给出自定义种子。自定义优先。
  "preset": "graphite-blue",
  "seeds": {
    "primary": "#2f3540", // 主题色，hex
    "accent": "#3b82f6"   // 副色，hex
  }
}
```

装载语义（待实现）：读取后把两个 hex 解析成 `--velar-primary/-rgb` 与 `--velar-accent/-rgb`
注入到根节点内联样式，等价于切换一个自定义 preset。缺省（文件缺失/字段省略）= `velar-indigo`。
`accent` 省略时回落 `= primary`（单色）。server host 复用同一 config 机制（文件 / env）。

## 守卫

- `velaros/ui-color-literal-closure`（arch-guard，architecture 层）：组件层禁裸 hex/rgb/hsl；令牌目录
  豁免。存量 baseline 冻结、只降不升。存量→令牌的收敛随 renderer 收割批推进，进度见
  `packages/ui/README.md` 的 Backlog 节。
