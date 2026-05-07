# Browser Runtime

## 模块范围

- 代码目录：`src/main/infrastructure/browser/**`
- 上游：browser tools、system service/browser service、workspace root service、agent context
- 下游：Electron webContents / BrowserView 相关运行时
- 相关测试：`src/test/main/infrastructure/browser/**`

## 职责

- 管理 Electron 浏览器会话。
- 执行页面导航、截图、交互、诊断、脚本注入。
- 管理 browser workspace artifacts。
- 自动保存页面快照。
- 提供浏览器页面 ready、site change、session closed 事件。

## 不负责

- 不定义 LLM 工具 schema。
- 不决定 agent 何时使用浏览器。
- 不写普通 workspace 文件。
- 不直接构建 renderer 页面状态。

## 入口文件

- `ElectronBrowserRuntime.ts`
- `BrowserSessionManager.ts`
- `BrowserSameViewNavigationBridge.ts`
- `BrowserSessionActionQueue.ts`
- `BrowserWorkspaceArtifactManager.ts`
- `BrowserRecipeSkeletonBuilder.ts`
- `BrowserWorkspaceAutoSnapshotService.ts`
- `BrowserPageScriptBuilder.ts`
- `BrowserElementQueryScriptBuilder.ts`
- `BrowserEvaluateScriptBuilder.ts`
- `BrowserExtractionScriptBuilder.ts`
- `BrowserInspectionScriptBuilder.ts`
- `BrowserPageScrollScriptBuilder.ts`
- `BrowserPageStorageScriptBuilder.ts`
- `BrowserTargetActionScriptBuilder.ts`
- `BrowserWaitForSelectorScriptBuilder.ts`
- `BrowserPageWaiter.ts`
- `BrowserDiagnosticsRecorder.ts`

## 主流程

```text
BrowserTools / browser tool-family modules / SystemBrowserService
  -> ElectronBrowserRuntime
  -> BrowserSessionManager
  -> page action / screenshot / evaluate
  -> BrowserWorkspaceArtifactManager
```

## 扩展点

- 新增页面动作：优先扩展 runtime，再由 tool 薄调用。
- 新增同视图导航桥规则：优先改 `BrowserSameViewNavigationBridge`，保持 `BrowserSessionManager` 负责 session lifecycle 和事件绑定。
- 新增 page inspection/target action/scroll/query/evaluate/storage/wait/extraction 脚本规则：优先改对应 `Browser*ScriptBuilder` helper，保持 `BrowserPageScriptBuilder` 出口稳定。
- 新增 artifact 类型：同步 artifact manager、shared 类型、tool/schema、renderer 展示。
- 新增 recipe skeleton 推导、模板步骤或输入名规则：优先改 `BrowserRecipeSkeletonBuilder`，保持 `BrowserWorkspaceArtifactManager` 负责 manifest/write façade。
- 新增自动快照策略：修改 auto snapshot service 和 workspace root service 交互。
- 新增 recipe 行为：优先在 browser recipe helper 内扩展 artifact reader/parser、执行计划、step runner、snapshot helper 或 run record helper，保持工具 schema 入口薄。

## 测试锚点

- `src/test/main/infrastructure/browser/BrowserSessionManager.test.ts`
- `src/test/main/infrastructure/browser/BrowserSessionActionQueue.test.ts`
- `src/test/main/infrastructure/browser/BrowserWorkspaceAutoSnapshotService.test.ts`
- `src/test/main/infrastructure/browser/BrowserPageWaiter.test.ts`
- `src/test/tools/collections/BrowserTools.test.ts`

## 常见风险

- browser site workspace 与普通 workspace 混用。
- 页面脚本 builder 中的 selector/DOM 规则与 tool schema 不一致。
- `BrowserPageScriptBuilder` 已拆成稳定 façade；继续修改时不要把页面脚本模板重新堆回主 builder。
- 截图或 artifact 路径未限制在 browser workspace。

## 文档同步触发点

修改 browser session 生命周期、页面动作、artifact、自动快照或 BrowserTools 拆分时，同步本文档和 [tools.md](./tools.md)。
