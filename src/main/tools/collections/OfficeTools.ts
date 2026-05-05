/**
 * OfficeTools.ts — Office 工具集公开入口（向后兼容 barrel）
 *
 * 原 3000+ 行单文件已拆分为 office/ 子目录下的功能模块：
 *   office/officeShared.ts      — 共享类型、Zod schema、路径/系统辅助
 *   office/wordTool.ts          — Word (.docx) 文档生成
 *   office/presentationTool.ts  — PPT (.pptx) 演示文稿生成
 *   office/spreadsheetTool.ts   — Excel (.xlsx) 工作簿生成
 *   office/pdfTools.ts          — PDF 转换/编辑/LaTeX 编译
 *   office/index.ts             — 子模块聚合出口
 *
 * ToolHelper.ts 中的 `export { officeTools } from './collections/OfficeTools'`
 * 无需修改，本文件直接 re-export 即可。
 */

export { officeTools } from './office/index'
