# Browser Runtime

## 模块范围

- Browser runtime package：`packages/browser-runtime/src/**`
- Browser tools package：`packages/browser-tools/src/**`
- Main auto snapshot bridge：`src/main/BrowserSnapshot.ts`
- System browser façade：`src/main/system/service/SystemBrowserService.ts`
- 相关测试：`src/test/main/infrastructure/browser/**`、`src/test/tools/collections/BrowserTools.test.ts`

## 职责

- 管理 Electron browser session、页面导航、脚本执行、等待、截图和 artifact。
- 协调浏览器内用户操作和模型工具操作：后台记录用户活动、在模型浏览器动作前等待用户空闲，并把用户活动摘要提供给下一轮 prompt。
- 构建 browser 页面 inspection / interaction / recipe 所需脚本。
- 提供 browser 工具 schema 和执行入口。
- 将页面 ready 后的 snapshot/recipe artifact 写入 browser workspace。

## 不负责

- 不决定 agent 角色或 prompt。
- 不直接管理 workspace root 授权。
- 不把 browser 工具注册进 ToolRegistry；注册由 main tools 完成。

## 入口文件

- `packages/browser-runtime/src/ElectronBrowserRuntime.ts`
- `packages/browser-runtime/src/BrowserActivityCoordinator.ts`
- `packages/browser-runtime/src/BrowserSessionManager.ts`
- `packages/browser-runtime/src/BrowserPageWaiter.ts`
- `packages/browser-runtime/src/BrowserWorkspaceArtifactManager.ts`
- `packages/browser-tools/src/Collection.ts`
- `packages/browser-tools/src/RecipeTools.ts`
- `src/main/BrowserSnapshot.ts`
- `src/main/system/service/SystemBrowserService.ts`

## 测试锚点

- `src/test/tools/collections/BrowserTools.test.ts`
- `src/test/main/infrastructure/browser/**`
- `src/test/main/services/system/SystemService.browserRecipePreview.test.ts`
