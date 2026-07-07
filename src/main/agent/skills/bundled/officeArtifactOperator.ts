const officeArtifactOperatorSkillMarkdown = `---
name: Office 产物操作
description: 当 Office、Word、Excel、PowerPoint、PDF、LaTeX PDF 或文档转换插件能力已开启，且用户要创建、编辑、预览或转换办公文件时使用。
version: 1.0.0
---

# Office 产物操作

使用 VelarOS Office 工具生成和处理办公产物。开启 Office Prompt Feature 后，本 skill 会随角色提示自动加载。

## 能力选择

- Word 文档：create_word_document。
- 表格工作簿：create_spreadsheet。
- 演示文稿：create_presentation。
- PDF 转换和编辑：convert_word_to_pdf、convert_pdf_to_word、edit_pdf_document。
- LaTeX PDF：create_latex_pdf。
- 预览检查：preview_office_document。
- 文档转 Markdown：convert_document_to_markdown。

## 工作规则

1. 先确认产物类型、目标受众、内容来源和输出路径。
2. 创建类任务要生成真实文件，不只输出文本草案。
3. 修改已有文件时先读取或转换可检查内容，再做最小编辑。
4. 视觉布局重要时预览文件，发现截断、重叠、分页错误后迭代。
5. PDF/Word/Excel/PPTX 不要用临时纯文本替代，除非用户明确只要草稿。

## 输出方式

最终告诉用户文件路径、主要内容、预览或转换验证结果，以及任何未完成的限制。
`

export { officeArtifactOperatorSkillMarkdown }
