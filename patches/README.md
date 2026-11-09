# 依赖补丁

## PPTX 图表字体与轴布局

`@file-viewer/pptx@3.3.1` 使用 Bun 的 `patchedDependencies`，属于用户批准的非维护第三方依赖源码补丁窄例外。安装仍消费 npm 官方发行包，图表能力与演示文稿渲染器的官方精确版本关系保持不变；不使用贡献 fork 作为产品发行源。

补丁修复两处已复现的上游问题：放映重挂载后 CSSOM 字体规则丢失，以及轴边距计算混入屏幕坐标导致缩放后的刻度裁切。修复来自上游所属 PPTX 模块的源码，作用范围仅为发行包内的 `dist/chart-text.js`、`dist/chart.js` 与对应文字模块声明，不增加 Desktop 产品层处理分支。

[来源清单](pptx-chart-layout.json) 记录原始包 integrity、源修提交、编译入口、补丁 SHA-256、应用前后文件 SHA-256 和未改变的许可证。`package.json` 与 `bun.lock` 持有固定包身份及补丁路径；补丁内容由版本控制固定，原始 npm integrity 不代表应用补丁后的文件摘要。

### 重现与验证

1. 从来源清单中的固定源码提交，使用 TypeScript 6.0.3 按 PPTX 包的 `tsconfig.json` 发射产物，再运行包内 `scripts/fix-esm-extensions.mjs`。
2. 在独立临时项目用 Bun 1.4.3 安装官方 `@file-viewer/pptx@3.3.1`，执行 `bun patch @file-viewer/pptx@3.3.1`。只将上述三个分发文件替换为发射产物，执行 `bun patch-commit node_modules/@file-viewer/pptx` 生成补丁。
3. 核对生成补丁、原始包及三个文件摘要，再执行 `bun install --frozen-lockfile`。日常安装无需上游检出或源码编译。
4. 通过图表能力包和 `renderer-pptx` 确认解析到同一补丁实例；运行 `node --test tests/scripts/browser/pptx-chart-layout.test.mjs`，验证实际发行入口的缩放、放映重挂载和字体。

当前修复场景使用合成图表，不包含用户文档。源码与许可证保持原有上游归属，贡献分支只用于上游 PR。

上游贡献为 [file-viewer #468](https://github.com/flyfish-dev/file-viewer/pull/468)，仅包含 PPTX 源修、测试与合成图表证据。本补丁不调整显式 min/max 数值轴的端点留白。

### 退役条件

当上游正式发布含修复的不可变版本，且 Desktop 对实际新发行包的消费验证通过后，更新相应官方依赖，删除 `patchedDependencies` 条目、本补丁和来源清单。不在本仓维护独立 PPTX 发布分支。
