---
name: 无障碍(a11y)调试
description: 当用户要检查「无障碍/可访问性/a11y」「语义化 HTML」「ARIA 标签」「键盘导航」「触控目标」「颜色对比度」时使用：按 web.dev 准则用浏览器工具逐项审计并给出修复建议。
spaces: browser
version: 1.0.0
---

# 无障碍（a11y）调试

## 核心概念

**可访问性语义 vs 视觉呈现**：`opacity: 0` 对屏幕阅读器仍然可见,`display: none` 和 `aria-hidden="true"` 才是语义隐藏。审计时以页面语义结构为准、视觉截图为辅。

**查 web.dev 文档技巧**：需要查具体准则（如 accessible-tap-targets）时,给 URL 加 `.md.txt` 后缀（`https://web.dev/articles/accessible-tap-targets.md.txt`）可拿到干净的 markdown 原文。

## 审计工作流

### 1. 浏览器原生问题清单

Chrome 会自动检查常见 a11y 问题（缺 label、非法 ARIA、低对比度）。先用 `browser:list_console_events` / `browser:get_page_diagnostics` 扫一遍加载期与运行期的 issue,零成本拿到第一批线索。

### 2. 语义与结构

1. `browser:inspect_page` 拿页面结构,`browser:query_elements`（按 role/文本）定位地标与标题。
2. **标题层级**：h1→h2→h3 应逐级递进,不跳级。用 `browser:evaluate_script` 快速导出大纲：

```javascript
() => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(h => `${h.tagName} ${h.textContent.trim().slice(0, 60)}`)
```

3. **阅读顺序**：DOM 顺序驱动读屏顺序。`browser:capture_screenshot` 对照视觉排布,发现 float/absolute 造成的视觉≠逻辑顺序问题。

### 3. 标签、表单与替代文本

- 交互元素必须有可访问名称（纯图标按钮不能是空名）。
- 图片查 `alt`；找「孤儿输入框」（无关联 label）：

```javascript
() => [...document.querySelectorAll('input, select, textarea')]
  .filter(i => {
    const hasId = i.id && document.querySelector(`label[for="${i.id}"]`)
    const hasAria = i.getAttribute('aria-label') || i.getAttribute('aria-labelledby')
    return !hasId && !hasAria && !i.closest('label')
  })
  .map(i => ({ tag: i.tagName, id: i.id, name: i.name, placeholder: i.placeholder }))
```

### 4. 焦点与键盘导航

1. `browser:act` `action=press_key` `key=Tab`（或 Shift+Tab）逐步移动焦点。
2. 每步用 `browser:evaluate_script` 读当前焦点,验证落点符合预期、无「键盘陷阱」：

```javascript
() => { const el = document.activeElement; return { tag: el?.tagName, id: el?.id, text: el?.textContent?.trim().slice(0, 50), role: el?.getAttribute('role') } }
```

3. 弹窗打开时焦点必须移入弹窗并被圈闭,关闭后归还原处。

### 5. 触控目标尺寸

web.dev 标准：触控目标至少 **48×48px** 且留有间距。对可疑元素:

```javascript
() => [...document.querySelectorAll('a, button, [role="button"], input, [onclick]')]
  .map(el => { const r = el.getBoundingClientRect(); return { text: el.textContent?.trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) } })
  .filter(t => (t.w > 0 && t.h > 0) && (t.w < 48 || t.h < 48))
```

### 6. 颜色对比度

先看第 1 步的原生 issue 是否已报 Low Contrast；需要手测单个元素时（WCAG AA:正文 4.5:1,大字 3:1）：

```javascript
el => {
  const rgb = s => { const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/); return m ? [+m[1], +m[2], +m[3]] : [255, 255, 255] }
  const lum = ([r, g, b]) => { const a = [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return a[0] * .2126 + a[1] * .7152 + a[2] * .0722 }
  const st = getComputedStyle(el), l1 = lum(rgb(st.color)), l2 = lum(rgb(st.backgroundColor))
  return { color: st.color, bg: st.backgroundColor, contrastRatio: ((Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05)).toFixed(2) }
}
```

注意：简化算法不含透明度/渐变/背景图;复杂背景（文字压图）时改用 `browser:capture_region` 截图目测可读性,或建议注入 axe-core 做产线级审计。

### 7. 文档级全局检查

```javascript
() => ({
  lang: document.documentElement.lang || '缺失 - 读屏器需要它决定发音',
  title: document.title || '缺失 - 页面上下文必需',
  viewport: document.querySelector('meta[name="viewport"]')?.content || '缺失 - 注意 user-scalable=no 是坏实践',
  reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches ? '已启用' : '未启用',
})
```

顺带可用 `browser:act` `action=configure_emulation` `reducedMotion=reduce` 验证页面是否真的尊重减少动效偏好。

## 产出

按「问题 → 违反的准则 → 定位（selector/截图）→ 修复建议」结构化输出,严重度排序:阻断读屏 > 键盘不可达 > 对比度/尺寸 > 文档元数据。
