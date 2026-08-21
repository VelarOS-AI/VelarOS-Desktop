---
name: LCP 加载性能调优
description: 当用户问「页面加载慢」「LCP/首屏渲染慢」「Core Web Vitals 优化」「主图出来得太慢」时使用：用 browser:performance 录制 trace、拆解 LCP 四段瓶颈并给出修复方案。
spaces: browser
version: 1.0.0
---

# LCP（Largest Contentful Paint）调试与优化

LCP 衡量页面主内容多快可见：从导航开始到视口内最大图片/文本块渲染完成。
**Good ≤ 2.5s / Needs improvement 2.5–4.0s / Poor > 4.0s**。移动端约 73% 的页面 LCP 元素是图片。

## LCP 四段拆解（诊断的钥匙）

四段顺序衔接、无缝隙无重叠，加起来就是完整 LCP。**先定位瓶颈段，再动手优化**：

| 子段 | 理想占比 | 含义 |
| --- | --- | --- |
| TTFB | ~40% | 导航开始 → 收到 HTML 首字节 |
| Resource load delay | <10% | TTFB → 浏览器开始加载 LCP 资源 |
| Resource load duration | ~40% | LCP 资源下载耗时 |
| Element render delay | <10% | 资源下载完 → 元素渲染完成 |

两个 delay 段应趋近于零；哪个 delay 相对总量大，先修哪个。
**常见误区**：只压图片（缩短 load duration）而不查其他段——如果真正瓶颈是 render delay，图再小也没用。

## 调试工作流（按顺序执行）

### 1. 录制性能 trace

`browser:performance` `action=start_trace`（默认 reload=true + 5 秒自动停止），录出完整加载过程。
返回的摘要含 LCP 数值与「Available insights」清单，记下 insightSetId。

### 2. 深挖 LCP insights

对摘要里出现的以下 insight 逐个用 `browser:performance` `action=analyze_insight` 查看：

- **LCPBreakdown** —— 四段各自耗时（最重要，先看这个）
- **DocumentLatency** —— 服务器响应/TTFB 问题
- **RenderBlocking** —— 阻塞渲染的资源
- **LCPDiscovery** —— LCP 资源是否能被尽早发现

### 3. 确认 LCP 元素

用 `browser:evaluate_script` 跑「识别 LCP 元素」代码段（见下），拿到元素标签与资源 URL。
`url` 为空说明 LCP 是文本节点（没有资源加载段，直接看 TTFB/render delay）。

```javascript
async () => await new Promise(resolve => {
  new PerformanceObserver(list => {
    const last = list.getEntries().at(-1)
    resolve({
      element: last.element?.tagName, id: last.element?.id,
      className: last.element?.className, url: last.url,
      startTime: last.startTime, renderTime: last.renderTime,
      loadTime: last.loadTime, size: last.size,
    })
  }).observe({ type: 'largest-contentful-paint', buffered: true })
})
```

### 4. 查网络瀑布

`browser:list_network_events`（按 Image/Font 过滤），再用 `browser:get_network_request` 看 LCP 资源详情：

- **开始时间**：LCP 资源比首个资源晚很多才开始 → 存在 load delay
- **耗时**：下载时间长 → 文件太大或服务器慢

### 5. 审查 HTML 常见问题

用 `browser:evaluate_script` 跑「常见问题审计」：

```javascript
() => {
  const issues = []
  document.querySelectorAll('img[loading="lazy"]').forEach(img => {
    if (img.getBoundingClientRect().top < window.innerHeight)
      issues.push({ issue: '视口内的懒加载图片', element: img.outerHTML.slice(0, 200), fix: '移除 loading="lazy"——首屏图片不该懒加载' })
  })
  document.querySelectorAll('img:not([fetchpriority])').forEach(img => {
    const r = img.getBoundingClientRect()
    if (r.top < window.innerHeight && r.width * r.height > 50000)
      issues.push({ issue: '大尺寸首屏图片缺少 fetchpriority', element: img.outerHTML.slice(0, 200), fix: '加 fetchpriority="high"' })
  })
  document.querySelectorAll('head script:not([async]):not([defer]):not([type="module"])').forEach(s => {
    if (s.src) issues.push({ issue: 'head 中的阻塞渲染脚本', element: s.outerHTML.slice(0, 200), fix: '加 async/defer 或移到 body 末尾' })
  })
  return { issueCount: issues.length, issues }
}
```

## 优化策略（按瓶颈段对症下药）

1. **消除 resource load delay（目标 <10%）** —— 最常见瓶颈
   - LCP 图片走标准 `<img src>`，**绝不** `loading="lazy"`；JS/CSS 注入或 `data-src` 会推迟发现
   - HTML 中不可发现时加 `<link rel="preload" fetchpriority="high">`；`<img>` 上加 `fetchpriority="high"`
   - 跨域资源加 `<link rel="preconnect">`
2. **消除 element render delay（目标 <10%）**
   - 内联关键 CSS、defer 非关键 CSS/JS；避免 head 里的同步脚本
   - 拆分阻塞主线程的长任务；SSR 让元素直接出现在初始 HTML
3. **压缩 resource load duration（目标 ~40%）**
   - 现代格式（AVIF/WebP）+ `srcset` 响应式尺寸；CDN；`Cache-Control`
   - 文本被 Web 字体阻塞时用 `font-display: swap`
4. **压缩 TTFB（目标 ~40%）**
   - 减少重定向、优化服务端响应、边缘缓存 HTML、确保 bfcache 可用

## 验证与弱环境压测

- **验证**：修完重录 trace（`action=start_trace`），对比四段占比——瓶颈段应明显缩小。
- **压测**：实验室数据 ≠ 真实体验。用 `browser:act` `action=configure_emulation` 传
  `networkThrottling: "fast-3g"` + `cpuThrottlingRate: 4` 模拟中端手机，再录 trace,
  能暴露只在弱网/低端设备上出现的问题。测完记得用 `networkThrottling: "none"`、`cpuThrottlingRate: 1` 恢复。

## 附：哪些元素会被算作 LCP

`<img>`、`<svg>` 内 `<image>`、`<video>`（取 poster 或首帧）、`url()` 背景图、含文本的块级元素。
排除:opacity 0、覆盖全视口的背景、低信息量占位图。尺寸按视口内可见区域算（图片取可见尺寸与原始尺寸的较小者），margin/padding/border 不计。
