# `.velaros/dev.json` Provider Script（本地开发扩展）

VelarOS 支持在**不改动应用本体**的前提下，从 `.velaros/dev.json` 注入自定义模型 provider 脚本。这套机制走
`packages/model-runtime/src/ProviderScriptRegistry.ts`（`@velaros-ai/model-runtime` 已随拆仓迁出至 kernel 仓
`../VelarOS-Kernel/packages/model-runtime`）。

## 加载位置与顺序

启动时按顺序探测这两个配置，先命中先用：

1. `<当前工作目录>/.velaros/dev.json`
2. `~/.velaros/dev.json`（发给最终用户时用这个——全局生效，与具体项目无关）

脚本路径**相对 `.velaros/` 目录**解析（也支持绝对路径）。

## `dev.json` 结构

```json
{
  "providerScripts": {
    "enabled": true,
    "scripts": ["provider-scripts/example-provider.js"]
  }
}
```

- `providerScripts.enabled: false` → 整体停用。
- `scripts[]` 每项可以是字符串路径，或 `{ "path": "...", "enabled": true }`。
- 兼容旧写法：顶层直接写 `"scripts": [...]`。

以上例子对应的磁盘布局（全局安装）：

```
~/.velaros/
├── dev.json
└── provider-scripts/
    └── example-provider.js
```

## Provider 脚本契约

脚本用 **CommonJS** 加载（`require`），导出形式任选其一：

- 直接导出定义对象；
- 导出 `default` 对象；
- 导出 `{ createProviderScript({ helpers }) { return def } }`；
- 导出工厂函数 `({ helpers }) => def`。

定义对象 `ProviderScriptDefinition` 必须提供 `manifest`；运行能力按需实现：

| 字段                                | 作用                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `manifest`                          | provider 唯一 id、名称、说明、默认地址/密钥、默认模型、模型目录和可选能力声明；不得覆盖内置 provider |
| `createLanguageModelFactory(input)` | 返回语言模型工厂（对话/推理）                                                                        |
| `createEmbeddingRequest(input)`     | 返回 embedding 请求                                                                                  |
| `validate(input)`                   | 校验鉴权/连通性                                                                                      |
| `listModels(input)`                 | 返回可用模型目录                                                                                     |
| `resolveRuntimeMetadata(input)`     | 运行时元数据（上下文窗口等）                                                                         |
| `fetchTavily(input)`                | 代理 Tavily 搜索/提取                                                                                |

`helpers` 提供：`createOpenAI` / `createAnthropic` / `createGoogleGenerativeAI`（AI SDK provider 构造器）、`fetch`、`require`（相对脚本解析）、`hostRequire`（宿主解析）、`log`、`paths`（cwd/homeDir/velarosDir/scriptDir 等）、`host`（`openExternal` / `getUserDataPath` / `getAppVersion`）。

缺失时会抛：`<provider> 需要先在 .velaros/dev.json 注入 provider script。`

`manifest.models[].available` 会直接控制模型是否可选；`listModels()` 返回的同名模型状态会覆盖 manifest 初始状态。向量默认模型、是否锁定向量模型、内联补全模型也分别由 `embeddingModel`、`embeddingModelLocked`、`inlineCompletionModel` 声明。

## 安装脚本

把受信脚本和配置装到全局 `~/.velaros`：

```bash
mkdir -p ~/.velaros/provider-scripts
cp /path/to/example-provider.js ~/.velaros/provider-scripts/
# 若已存在 dev.json，只合并 providerScripts.scripts[]，不要覆盖
```

装好后重启应用（或触发 provider 脚本 reload），脚本 manifest 声明的 provider 才会进入配置和模型选择面。移除脚本后，旧持久化配置会在归一化阶段被丢弃，不会继续展示。

> 这套机制仅用于本地开发和受信调试，不经过应用内插件市场，也不会随 `package:bundle` 分发。AirJelly 的正式接入使用插件市场中的官方专用 AirJelly Injector：普通账号不可见，产物以密文落盘，并在官方账号在线授权后于主进程内存解锁。
