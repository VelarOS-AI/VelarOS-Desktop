# Office

使用 `velaros:office-documents` 创建 Word、PowerPoint、Excel，读取和编辑 PDF。先从当前运行环境的能力目录查询需要的操作接口和示例，再调用。

选择适合任务的操作：createWord、createPresentation、createSpreadsheet、readPdf、editPdf、preview。生成后用 preview 核对实际内容与结构；结构解析不等于视觉布局已经通过。根据实际输出判断是否还需进一步检查。覆盖已有文件必须显式指定 overwrite。

现有 Word 文档转 PDF 用 `velaros:office` 的 `wordToPdf`，由本机 LibreOffice 转换。LaTeX 源文件用同一模块的 `latexToPdf`，由本机 LaTeX 编译器生成 PDF。转换器缺席时，按操作返回的错误说明告知用户。
