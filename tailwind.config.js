/** @type {import('tailwindcss').Config} */

export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,vue}"],
  theme: {
    container: {
      center: true,
    },
    extend: {
      colors: {
        cream: '#FBF6EC',
        'cream-deep': '#F6EEDD',
        paper: '#FFFFFF',
        'paper-soft': '#FDF7EE',
        ink: '#3A3128',
        'ink-soft': '#5C5142',
        muted: '#94887A',
        line: '#EADFCB',
        'line-strong': '#DFD0B5',
        accent: {
          DEFAULT: '#E8A33D',
          hover: '#D9912B',
          soft: '#FBEFD8',
          ink: '#8A5A16',
        },
      },
    },
  },
  plugins: [],
};
