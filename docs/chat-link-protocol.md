# 文本链接协议

模型使用标准 Markdown 链接。UI 按 URI scheme 生成控件，宿主负责打开。

```md
[报告](file:///Users/mac/Documents/report%20final.pdf)
[源码](file:///Users/mac/project/src/main.ts)
[Windows 文件](file:///C:/work/app/src/main.ts)
[官网](https://example.com/docs?q=example#usage)
```

文件采用 [RFC 8089](https://www.rfc-editor.org/rfc/rfc8089.html)，链接语法采用 [CommonMark](https://spec.commonmark.org/0.31.2/#links)。模型依据 `runtime.environment.cwd` / `home` 与实际读取回执生成绝对 URI。

| 目标 | 语法 | 点击行为 |
| --- | --- | --- |
| 文件 | `file:///绝对路径` | 当前会话的文件预览 |
| 网页 | `https://host/path`、`http://host/path` | 应用浏览器；旁边提供外部打开图标 |

```text
空格              → %20
文件名中的 #       → %23
文件名中的 %       → %25
file:///C:/a.txt   → C:/a.txt
file:///tmp/%2520  → /tmp/%20
```

UI 使用 WHATWG URL 解析 URI，文件路径按 UTF-8 解码一次。文件 authority 接受空值与 localhost；文件 URI 完整表示路径，文件名中的保留字符使用百分号编码。网页保留 query 与 fragment。

```ts
type MessageLinkTarget =
  | { kind: 'file'; uri: string; path: string }
  | { kind: 'web'; url: string }
```

`messageMarkdownLinks.utils.ts` 负责解析，`useMessageMarkdownComponents.tsx` 负责渲染。文件显示图标、标签及真实 URI tooltip；网页复用现有链接与外部打开控件。复制消息保留原始 Markdown。

Streamdown 使用 `remend: { linkMode: 'text-only' }`：

```text
[报告](file:///tmp/report.pdf  → 报告（文本）
[报告](file:///tmp/report.pdf) → 文件打开控件
```

HTML sanitizer 允许 anchor 的 file scheme；校验通过的文件链接交给宿主控件，其余内容保持 Streamdown 的过滤链路。宿主收到解析后的绝对路径，复用当前项目、系统或浏览器空间的访问校验与打开入口。解析失败显示文本，打开失败显示错误。

Platform 的运行说明提供文件与网页两类短示例。完整能力类型继续保留。
