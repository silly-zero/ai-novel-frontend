/** @type {import('tailwindcss').Config} */

// 颜色 token 引用 CSS 变量（见 src/style.css），
// 这样所有 `bg-cream`/`text-ink` 等工具类在暗色模式下自动切换，无需逐组件加 dark: 前缀。
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,vue}"],
  theme: {
    container: {
      center: true,
    },
    extend: {
      colors: {
        cream: 'rgb(var(--color-cream) / <alpha-value>)',
        'cream-deep': 'rgb(var(--color-cream-deep) / <alpha-value>)',
        paper: 'rgb(var(--color-paper) / <alpha-value>)',
        'paper-soft': 'rgb(var(--color-paper-soft) / <alpha-value>)',
        ink: 'rgb(var(--color-ink) / <alpha-value>)',
        'ink-soft': 'rgb(var(--color-ink-soft) / <alpha-value>)',
        muted: 'rgb(var(--color-muted) / <alpha-value>)',
        line: 'rgb(var(--color-line) / <alpha-value>)',
        'line-strong': 'rgb(var(--color-line-strong) / <alpha-value>)',
        accent: {
          DEFAULT: 'rgb(var(--color-accent) / <alpha-value>)',
          hover: 'rgb(var(--color-accent-hover) / <alpha-value>)',
          soft: 'rgb(var(--color-accent-soft) / <alpha-value>)',
          ink: 'rgb(var(--color-accent-ink) / <alpha-value>)',
        },
      },
    },
  },
  plugins: [],
};
