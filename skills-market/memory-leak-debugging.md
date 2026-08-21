---
name: 内存泄漏排查
description: 当用户报告「内存占用高」「越用越卡」「OOM」或想分析 heapsnapshot / 找内存泄漏时使用：用 browser:performance 采集堆快照三部曲，配 memlab 定位泄漏链，并按常见泄漏模式修复。
spaces: browser
version: 1.0.0
---

# 内存泄漏排查（浏览器页面）

## 铁律

- **绝不把 `.heapsnapshot` 文件读进上下文**——动辄几百 MB，必须用 memlab 等外部工具分析。
- **先隔离**：确认泄漏在浏览器页面（本技能）还是 Node 服务端（直接用 memlab 对 Node 进程采样）。
- **常见元凶**：未移除的事件监听、游离 DOM 节点、闭包引用、意外全局变量、无上限缓存。
  注意:游离 DOM 有时是刻意的缓存——动手改代码前先向用户确认。

## 工作流

### 1. 三快照采集法（放大 + 对照）

用浏览器工具把页面操作到目标状态,在三个时点采快照:

1. **基线**：进入页面稳定后 —— `browser:performance` `action=take_heapsnapshot` `path=artifacts/memory/baseline.heapsnapshot`
2. **目标**：执行可疑操作（开弹窗、切路由、加载列表……）。**同样的操作重复 10 次**放大泄漏信号,再采 `target.heapsnapshot`
3. **终态**：把页面操作回原状（关弹窗、返回原路由）,采 `final.heapsnapshot`——已释放的内存不该留在这份里

操作页面用 `browser:act`（点击/填写/导航），确认页面状态用 `browser:inspect_page`。

### 2. memlab 找泄漏链（推荐）

快照落在浏览器工作区 `artifacts/memory/`（结果里有绝对路径）。用命令行运行 memlab 分析（需要系统/项目工作区的命令执行能力;在浏览器空间时派子 agent 或请用户切换）:

```bash
npx memlab find-leaks --baseline <baseline路径> --target <target路径> --final <final路径>
```

单份快照看大对象分布:

```bash
npx memlab analyze snapshot --snapshot <路径>
```

memlab 输出 retainer trace(谁引用着泄漏对象)——拿着这条链去代码里找根因。

### 3. 按泄漏模式定位代码

| 模式 | 特征 | 修复 |
| --- | --- | --- |
| 未移除的事件监听 | 挂在 window/document/长命对象上的 listener 拽住整个闭包 | 组件卸载时 `removeEventListener` |
| 游离 DOM 节点 | 节点已出树但仍被 JS 变量引用 | **先问用户**是否刻意缓存;确认泄漏再置 null/收窄作用域 |
| 意外全局变量 | 非严格模式漏写声明、或显式挂 window | 严格模式 + 规范声明 |
| 闭包引用 | 闭包捕获了外层大对象 | 用完置 null,或重构不捕获 |
| 无上限缓存 | Map/数组只进不出 | 加上限 / LRU / 改 WeakMap·WeakSet |

### 4. 快速旁证（不下快照的轻量确认)

用 `browser:evaluate_script` 粗看内存走势(仅 Chromium,数值仅供趋势参考):

```javascript
() => performance.memory ? {
  usedJSHeapSizeMB: (performance.memory.usedJSHeapSize / 1048576).toFixed(1),
  totalJSHeapSizeMB: (performance.memory.totalJSHeapSize / 1048576).toFixed(1),
} : { unsupported: true }
```

操作前后各跑一次、重复几轮,used 持续单调上涨即泄漏强信号,再走三快照流程实锤。

## 验证修复

修完后重跑同样的三快照流程:final 相对 baseline 的增长应回落到正常波动;memlab 不再报同一条 retainer trace。
