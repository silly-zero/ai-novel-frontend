import { describe, expect, it } from 'vitest'
import { formatChapterTitle } from './chapterTitle'

describe('formatChapterTitle', () => {
  it('shows the default chapter number when no title is set', () => {
    expect(formatChapterTitle(3, '')).toBe('第3章')
    expect(formatChapterTitle(3, null)).toBe('第3章')
    expect(formatChapterTitle(3, '   ')).toBe('第3章')
  })

  it('keeps a default placeholder title as-is', () => {
    expect(formatChapterTitle(3, '第3章')).toBe('第3章')
  })

  it('prefixes a custom or generated title with the chapter number', () => {
    expect(formatChapterTitle(3, '密门之后')).toBe('第3章 · 密门之后')
  })

  it('does not double-prefix when the title already contains the chapter number', () => {
    expect(formatChapterTitle(3, '第3章 密门之后')).toBe('第3章 密门之后')
    expect(formatChapterTitle(3, '第 3 章：密门之后')).toBe('第 3 章：密门之后')
    // 中文数字章节号同样不重复补前缀（与后端 formatChapterTitle 规则一致）。
    expect(formatChapterTitle(3, '第三章 密门之后')).toBe('第三章 密门之后')
  })
})
