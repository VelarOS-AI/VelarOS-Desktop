# Office 工具族体检与根治（2026-07-16 首次真机验收）

Office 工具族（packages/office-tools,9 个工具）此前**从未被端到端测试过**;首次 hooks 真机
验收抓出 3 个致命 bug 并全部修复。改动 office 工具、工具空间策略或写授权前必读。

## 三个 bug 与根治

### 1. 整族工具在任何空间都不可达（结构性矛盾）
- 分类作用域 `scope:'system'`（只许 system 空间）× 工具可用性 `ctx.hasWorkspaceRoot()`
  （只在 project 空间为真）——两个门互斥,真机表现:分类可开启、7 个 promptFeatures 全开,
  但 9 个工具全部 `runtime.unavailable`。
- 修复:`toolSpacePolicy` office → `scope:'shared'`+`tier:'on-demand'`（对齐 memory/knowledge
  先例）;`officeShared.toolRequiresWorkspace` 改为「执行根可解析」判据——project 用项目根、
  system 回落会话 scratch 根、browser 用浏览器工作区根,三空间皆可产出文档。

### 2. system 空间子目录写入被授权门误拒
- `WorkspaceAuthorization.prepareMutationWorkspace` 的 `wasActive` 只做根路径**全等**比较;
  project 空间靠 `findProjectRootForPath` 兜住子目录,而 system 空间 scratch 根不在注册表,
  任何子目录产物（office-test/x.docx）都被拒,且文案误导为「跨项目执行/派子 Agent」。
- 修复:全等之外增加 `isPathInsideRoot` **根内包含**判定（激活根/执行根皆查）。
  「不激活不切换」的产品裁决保持不动——根外目标仍拒。

### 3. convert_pdf_to_word 静默产出空文档（docx 双包危害）
- `wordTool` 顶层静态 `import 'docx'`（esbuild `packages:'external'` 下= require CJS 副本）,
  而 `pdf.tool` 用 `await import('docx')` 拿 Document/Packer（→ ESM 副本）。Packer(ESM)
  不认 Paragraph(CJS) 原型,把段落序列化成 `<rootKey>w:p</rootKey>` 垃圾——工具报成功、
  产物 8.5KB、正文零文本。
- 修复:统一为静态导入（wordTool 已静态加载,动态无懒加载收益）。
- **铁律:office-tools 内对同一文档库（docx/exceljs/pptxgenjs/pdf-lib）禁止混用静态+动态
  导入**——CJS/ESM 双实例的 instanceof 失配是静默的。
- 验证金标:夹具 PDF 内嵌答案 token,转换产物必须含该 token（不能只看字节数/报成功）。

## 环境依赖清单（真机状态)

| 依赖 | 用途 | 缺失行为 |
| --- | --- | --- |
| LibreOffice `soffice` | word→pdf、旧 .doc 归一化 | 结构化跳过 `missingCommand:'soffice'`+替代建议 ✅ |
| LaTeX（tectonic/xelatex 等) | create_latex_pdf | 结构化跳过 `missingCommand:'tectonic'` ✅ |
| MarkItDown venv runtime | convert_document_to_markdown | 插件禁用即隐藏（hideWhenUnavailable);dev 从 out/resources 回落解析 |

坑:markitdown 曾被 `system.appResourcePlugins.disabled` 禁用导致工具隐身——测试前先
`velar-hooks plugin enable markitdown`。

## 验收基线（全部真机通过)

单会话连续 10 步:create word/xlsx/pptx → preview×3（结构解析正确)→ edit_pdf 加戳
（pdfjs 权威解析验证)→ pdf→word（金标 token 命中)→ word→pdf/latex 优雅跳过 →
markitdown 转换 ✅。产物落 system 空间会话 scratch 根（.data/.../sessions/<id>/workspace）。

## 第二轮清尾（同日）

- **preset/guided 简化面**:六个面(word/sheet/ppt × preset/guided)契约校验全过(surface
  schema→normalize→完整 schema 复验,与 ExecutionPolicy 管线同构);guided 面真机 E2E 3/3
  (run-profile compact 即 guided,balanced=direct,expanded=expert;preset 无 run-profile 直达)。
- **showGridLines 死参数**:已接进 exceljs sheetView(含"无冻结但关网格线"分支),真机 XML
  验证 `showGridLines="0"`。
- **字符串化 sheets 静默丢数据**(顺手抓的第 4 个 bug):模型把结构化 sheets 序列化成 JSON
  字符串传入(union 合法),文本解析分支把 sheet 对象数组当行数据,数据+showGridLines 全部
  静默丢弃且报成功。修复=`parseStringifiedSpreadsheetSheets` 宽容恢复(识别「每项带 rows
  数组」的 JSON 字符串→补 name→过 zod→结构化路径)。**同类隐患**:word 的 blocks、ppt 的
  slides 也是「数组|字符串」union,字符串化传入会被当 Markdown/文本解析——尚未做恢复,
  接报后按同款模式修。
- **office 旅程已入 agent-lab**:`bun run agent-lab run --suite office`(`desktop-office-pipeline` 单会话 A→B 流水线;
  A=创建/预览/guided 简化面,B=PDF 链金标 token/转换器兜底;判据开箱验产物+
  runtime.unavailable 回退哨兵)。

已知欠账:旧 .doc 路径、LibreOffice/LaTeX 真实转换（本机无二进制,装上后 office 电池 B 组
自动切到真实转换断言)、word/ppt 字符串化 union 恢复。
