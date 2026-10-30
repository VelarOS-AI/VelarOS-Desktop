# 文本中的文件路径与网页链接

软件自动识别 Markdown 链接目标中的本地绝对路径，无需模型添加文件协议或手动编码路径。网页链接按普通 URL 打开。

```md
[报告](</Users/mac/Documents/report final.pdf>)
[Windows 文件](D:/work/report.xlsx)
[证据目录](D:/work/evidence/)
[官网](https://example.com/docs?q=example#usage)
```

`messageMarkdownLinks.utils.ts` 识别 Windows 盘符、正反斜杠和 macOS/Linux 绝对路径，统一处理中文、空格和文件名中的保留字符。Markdown 解析器编码的路径只解码一次。普通正文、代码、相对路径与 UNC 地址不猜测为本地文件入口。

`useMessageMarkdownComponents.tsx` 将文件目标交给宿主，复用当前会话的访问校验与打开入口；网页使用应用浏览器，并提供外部打开图标。复制消息保留原始内容。链接在流式输出中尚未完整时只显示文字。

HTML 与图片仍经过过滤，自动路径识别只作用于链接目标。无法识别的目标显示原标签，不泄漏内部 blocked 标记；打开失败给出错误。模型运行说明不再规定额外的文件链接协议。
