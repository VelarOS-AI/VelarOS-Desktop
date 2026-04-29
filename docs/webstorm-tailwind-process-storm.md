# WebStorm Tailwind 进程风暴处置手册

## 背景

本项目使用 Tailwind CSS 4、Vite、CSS Modules，并在大量 `.module.css` 文件里使用 `@apply`。这个组合在浏览器运行时没有明显额外成本，但会显著放大本地开发工具链压力，尤其是 WebStorm 的 Tailwind CSS Language Server。

截至本次排查，项目内有：

- `49` 个 renderer CSS 文件
- `46` 个 CSS 文件包含 `@apply`
- `603` 处 `@apply`

WebStorm 日志显示，它曾多次把几十个 `.module.css` 文件识别为 Tailwind project/config，并同时处理其它已打开项目，例如 `/Users/mac/vela` 和 `/Users/mac/Airjelly`。高峰时 macOS 进程创建能力被打满，WebStorm 连 `/usr/bin/git`、`/bin/ps` 都无法启动。

## 现象

- `tailwindcss-language-server`、`oxide-helper.js` 进程数量异常增长
- WebStorm 卡顿、索引反复进入 dumb mode
- Git、终端命令、Vite、TypeScript 或 Electron 偶发无法启动
- 可能出现 `posix_spawn failed`、`fork failed`、`EAGAIN`、`os error 35`
- `bun run cleanup:tailwind --dry-run` 能看到大量 `webstorm-tailwind` 或 `webstorm-tailwind-worker`

## 快速止血

先清理当前残留：

```bash
bun run cleanup:tailwind
```

再启动常驻保护：

```bash
bun run watch:tailwind
```

`watch:tailwind` 只监控 WebStorm Tailwind 相关进程：

- `tailwindcss-language-server`
- `oxide-helper.js`

默认行为：

- 每 `1s` 扫描一次
- 发现目标先发送 `SIGTERM`
- `3s` 后仍存在则升级 `SIGKILL`

需要先确认目标时：

```bash
bun run watch:tailwind --once --dry-run
```

## 根因链路

### 1. Tailwind v4 以 CSS 文件作为入口

WebStorm 官方文档说明：Tailwind CSS 4 下，Tailwind CSS Language Server 会寻找包含 `@import "tailwindcss"` 的 CSS 文件作为项目配置入口。

本项目的真实 Tailwind 入口是：

```text
src/renderer/src/index.css
```

### 2. CSS Modules 会逐文件处理

Tailwind 官方兼容性文档说明：CSS Modules 可以和 Tailwind 共存，但不推荐大量混用。Vite、Parcel、Turbopack 等构建工具会分别处理每个 CSS Module；如果项目里有 50 个 CSS Modules，Tailwind 可能需要运行 50 次。

这主要影响：

- dev server 性能
- IDE Language Server 性能
- build 性能

不主要影响：

- 浏览器运行时执行性能

因为 `@apply` 会在构建期展开，浏览器最终看到的是普通 CSS。

### 3. `@apply` 让每个 module 都需要 Tailwind 上下文

单个 `@apply` 本身不是问题。问题是大量 `.module.css` 文件都使用 `@apply`，导致每个 CSS Module 都需要 Tailwind theme / utility 上下文。

在 WebStorm 自动检测过于积极时，这些 `.module.css` 会被反复当作 Tailwind project/config 候选处理。

### 4. 多项目同时打开会叠加放大

本次日志里同时出现：

```text
/Users/mac/VelarOS-Desktop
/Users/mac/vela
/Users/mac/Airjelly
```

如果多个项目都有 Tailwind v4、CSS Modules、`@apply`，WebStorm 会同时拉起 Tailwind LSP、TypeScript 服务、Git 检查和索引任务，进程数会被进一步放大。

## WebStorm 配置修复

优先在 WebStorm 里显式指定 Tailwind 入口，避免自动检测把多个 `.module.css` 当作项目入口。

路径：

```text
Settings -> Languages & Frameworks -> Style Sheets -> Tailwind CSS
```

在 `Configuration` 中填入：

```json
{
  "experimental": {
    "configFile": {
      "./src/renderer/src/index.css": "./src/renderer/src/**"
    }
  }
}
```

含义：

- 只把 `src/renderer/src/index.css` 作为 Tailwind v4 CSS 入口
- 只服务 `src/renderer/src/**`
- 避免 WebStorm 自动扫描出几十个 Tailwind project

配置后重启 Tailwind Language Server：

```text
Status Bar -> Language Services -> Tailwind CSS -> Restart
```

找不到入口时，直接重启 WebStorm。

## 验证

查看当前 WebStorm Tailwind 目标进程：

```bash
bun run cleanup:tailwind --dry-run
```

只看 Tailwind / WebStorm 相关进程：

```bash
ps -axo pid=,ppid=,stat=,etime=,%cpu=,%mem=,command= \
  | rg -i 'WebStorm|tailwindcss-language-server|oxide-helper'
```

查看 WebStorm 日志中的 Tailwind 行为：

```bash
rg -n -i 'TailwindLspServerDescriptor|tailwindcss-language-server|oxide|Creating projects|Adding watch patterns|posix_spawn' \
  ~/Library/Logs/JetBrains/WebStorm2026.1/idea*.log
```

如果配置生效，日志中不应该频繁出现一次性创建几十个 Tailwind configs/projects 的记录。

## 长期治理建议

### 优先减少 CSS Modules 里的 `@apply`

推荐方向：

- TSX 中直接使用 Tailwind utility class
- 组件级状态样式用 `clsx` / `StyleUtils.cn`
- 设计 token 使用 CSS 变量
- 复杂结构样式保留普通 CSS，而不是把 Tailwind utility 再包装一层

### 必须保留 `@apply` 时显式引用入口

如果某个 CSS Module 必须继续使用 `@apply`，可以加 `@reference` 引入全局 Tailwind 上下文：

```css
@reference "../index.css";

.button {
  @apply inline-flex items-center gap-2;
}
```

注意：`@reference` 解决的是上下文和正确性问题，不等于彻底解决工具链性能问题。大量 CSS Modules 仍然会被逐文件处理。

### 避免同时打开多个同构大项目

如果 WebStorm 同时打开多个 Tailwind v4 项目，建议关闭暂时不用的项目，或分别配置各自的 Tailwind `experimental.configFile`。

## 参考

- [WebStorm Tailwind CSS 文档](https://www.jetbrains.com/help/webstorm/tailwind-css.html)
- [Tailwind CSS Compatibility: CSS modules](https://tailwindcss.com/docs/compatibility)
- [Tailwind CSS IntelliSense `experimental.configFile`](https://github.com/tailwindlabs/tailwindcss-intellisense)
