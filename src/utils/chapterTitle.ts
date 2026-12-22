// formatChapterTitle 把章节标题格式化为“第N章 · 标题”：
// 默认标题（空或“第N章”）显示为“第N章”；模型拟定或用户自定义的标题前面补上章节序号，
// 除非标题本身已经包含“第N章”（阿拉伯或中文数字）。这样自动标题与手工标题都能保留章节序号。
const chapterNumberPrefixPattern = /^第\s*([0-9０-９零〇一二三四五六七八九十百两]+)\s*章/

export function formatChapterTitle(order: number, title: string | null | undefined): string {
  const defaultTitle = `第${order}章`
  const trimmed = (title ?? '').trim()
  if (!trimmed) return defaultTitle
  if (trimmed === defaultTitle) return defaultTitle
  if (chapterNumberPrefixPattern.test(trimmed)) return trimmed
  return `${defaultTitle} · ${trimmed}`
}
