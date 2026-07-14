# `.velaros/dev.json` Provider Script（开发者暗门）

VelarOS 支持在**不改动应用本体**的前提下，从 `.velaros/dev.json` 注入自定义模型 provider 脚本（例如 AirJelly）。这套机制走 `packages/model-runtime/src/ProviderScriptRegistry.ts`。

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
    "scripts": ["provider-scripts/airjelly-provider.js"]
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
    └── airjelly-provider.js
```

## Provider 脚本契约

脚本用 **CommonJS** 加载（`require`），导出形式任选其一：

- 直接导出定义对象；
- 导出 `default` 对象；
- 导出 `{ createProviderScript({ helpers }) { return def } }`；
- 导出工厂函数 `({ helpers }) => def`（AirJelly 用的就是这种）。

定义对象 `ProviderScriptDefinition` 关键字段（全部可选，按需实现）：

| 字段 | 作用 |
|---|---|
| `providerId` / `id` | provider 唯一 id（必填其一），需与预设 provider 对应 |
| `label` | 显示名 |
| `createLanguageModelFactory(input)` | 返回语言模型工厂（对话/推理） |
| `createEmbeddingRequest(input)` | 返回 embedding 请求 |
| `validate(input)` | 校验鉴权/连通性 |
| `listModels(input)` | 返回可用模型目录 |
| `resolveRuntimeMetadata(input)` | 运行时元数据（上下文窗口等） |
| `fetchTavily(input)` | 代理 Tavily 搜索/提取 |

`helpers` 提供：`createOpenAI` / `createAnthropic` / `createGoogleGenerativeAI`（AI SDK provider 构造器）、`fetch`、`require`（相对脚本解析）、`hostRequire`（宿主解析）、`log`、`paths`（cwd/homeDir/velarosDir/scriptDir 等）、`host`（`openExternal` / `getUserDataPath` / `getAppVersion`）。

缺失时会抛：`<provider> 需要先在 .velaros/dev.json 注入 provider script。`

## AirJelly：现成脚本

仓库已带：

- 脚本：`scripts/provider-scripts/airjelly-provider.js`
- 配置示例：`scripts/provider-scripts/dev.example.json`

**给最终用户安装**（把脚本装到全局 `~/.velaros`）：

```bash
mkdir -p ~/.velaros/provider-scripts
cp scripts/provider-scripts/airjelly-provider.js ~/.velaros/provider-scripts/
cp scripts/provider-scripts/dev.example.json ~/.velaros/dev.json   # 若已存在 dev.json，改为合并 scripts[]
```

装好后重启应用（或触发 provider 脚本 reload），AirJelly provider 即可用。

> 这套是「开发者暗门」：面向内测/受信用户手动注入，不经过应用内插件市场。分发时通常随 `package:bundle` 一起打进发行包的 `.velaros/` 目录，由安装 Skill 指导对方 AI 放到 `~/.velaros/`。见 [packaging.md](packaging.md)。
