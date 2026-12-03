# 依赖补丁

Desktop 0.3.33 起使用官方 `@file-viewer/*@3.3.7`，并退役 3.3.1 上的 Bun 补丁。回归通过 Chromium 核对 PPTX 图表缩放、放映重挂载和字体渲染。

原补丁的完整源码、摘要与重现步骤保存在 Git 历史的 Desktop v0.3.32。若需验证当前安装包，运行 `node --test tests/scripts/browser/pptx-chart-layout.test.mjs`。
