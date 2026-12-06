/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: {
          950: '#07090F',
          900: '#0C1018',
          850: '#111723',
          800: '#161E2E',
          700: '#1F2A3F',
          600: '#2A3852'
        },
        gold: {
          300: '#EBD399',
          400: '#D8B672',
          500: '#C49A4B',
          600: '#9A7431'
        },
        arcane: {
          400: '#38BDF8',
          500: '#0EA5E9',
          600: '#0284C7'
        }
      },
      fontFamily: {
        sans: ['"Segoe UI Variable"', '"PingFang SC"', '"Microsoft YaHei UI"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"Cascadia Code"', 'Consolas', 'monospace']
      }
    }
  },
  plugins: []
}
