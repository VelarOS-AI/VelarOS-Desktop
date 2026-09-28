# 文本链接协议（设计稿）

模型用标准 Markdown 链接声明目标，UI 按 URI scheme 生成控件，Desktop 负责实际打开。

## 模型输出

```md
[报告](file:///Users/mac/Documents/report.pdf)
[源码](file:///Users/mac/project/src/main.ts#L42)
[相关代码](file:///Users/mac/project/src/main.ts#L42-L58)
[Windows 文件](file:///C:/work/app/src/main.ts)
[官网](https://example.com/docs)
```

提示词提供上面两类示例与一句约定即可。文件路径取当前 `runtime.environment.cwd` / `home` 与实际读取回执，输出绝对 file URI。

## URI 约定

| 目标 | 语法 | 处理 |
| --- | --- | --- |
| 文件 | `file:///绝对路径` | 在当前会话的文件预览中打开 |
| 文件位置 | `file:///绝对路径#L42`、`#L42-L58` | 打开并定位；行号从 1 开始 |
| 网页 | `https://host/path`、`http://host/path` | 在应用浏览器打开，旁边沿用外部打开控件 |

文件 URI 采用 [RFC 8089](https://www.rfc-editor.org/rfc/rfc8089.html)；Markdown 链接采用 [CommonMark](https://spec.commonmark.org/0.31.2/#links)。`#L42-L58` 是本应用的行号扩展，独立于文件路径；标准 file URI 本身不定义源码行号。

```text
空格             → %20
文件名中的 #      → %23
文件名中的 %      → %25
file:///C:/a.txt  → Windows 盘符路径
```

URI 采用 UTF-8 百分号编码；解析按 [URL Standard](https://url.spec.whatwg.org/) 处理，路径只解码一次。文件 URL 的 authority 仅接受空值和 localhost；网页沿用完整 query / fragment。行号必须是正整数，结束行不小于开始行。

## 渲染合同

```ts
type MessageLinkTarget =
  | { kind: 'file'; uri: string; lines?: { start: number; end?: number } }
  | { kind: 'url'; url: string }
```

链接节点通过统一解析器产生上述目标；文件名、路径、扩展名和代码片段保持文本语义。文件控件显示文件图标与标签，网页控件显示链接标签与外部打开图标；hover 显示真实目标，复制保留原始 Markdown。

Streamdown 的未完成链接用 `remend: { linkMode: 'text-only' }` 显示标签，URI 和闭合括号到齐后才启用点击。已在当前依赖版本验证：

```text
[报告](file:///Users/mac/report.pdf  → 报告（文本）
[报告](file:///Users/mac/report.pdf) → 文件打开控件
```

UI 传递结构化目标；Desktop 对 file URI 去除已解析的位置片段，再以 Node `fileURLToPath` 按本机平台解析，复用会话文件打开入口。文件范围由项目、系统或浏览器空间原有校验决定；URI 本身不授予访问权限。解析失败显示文本，打开失败显示原因。

## 落地位置

| 仓库 | 职责 |
| --- | --- |
| Platform | 运行说明提供文件、网页两类短示例；完整能力类型继续保留 |
| UI | `messageMarkdownLinks.utils.ts` 负责 URI → 目标；`useMessageMarkdownComponents.tsx` 按类型渲染；行内代码按普通代码渲染 |
| Desktop | 接收目标，转换本机路径，复用 `ChatPage` 的文件预览与浏览器打开链路；向文件查看器传递行号 |

验收用例：无扩展名文件、中文与空格、`#` / `%`、Windows 盘符、单行与范围、流式分片、非法 URI、越界路径、普通代码文本、应用内打开及外部网页打开。解析器、流式渲染和宿主打开分别验证。
