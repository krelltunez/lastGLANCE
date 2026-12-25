import type { Config } from 'tailwindcss'
import plugin from 'tailwindcss/plugin'
import { SHORT_VIEWPORT, STACKED_VIEWPORT } from './src/utils/viewport'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        surface: {
          DEFAULT: '#0f172a',
          raised: '#1e293b',
          overlay: '#334155',
        },
        chore: {
          fresh: '#22c55e',
          mid: '#f59e0b',
          stale: '#ef4444',
        },
        glance: {
          green: '#4ade80',
          'green-dim': '#16a34a',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
      maxHeight: {
        // Bottom sheets and dialogs (src/index.css).
        sheet: 'var(--sheet-max)',
        dialog: 'var(--dialog-max)',
      },
      zIndex: {
        '60': '60',
      },
      keyframes: {
        'slide-up': {
          from: { transform: 'translateY(100%)' },
          to: { transform: 'translateY(0)' },
        },
      },
      animation: {
        'slide-up': 'slide-up 0.25s cubic-bezier(0.32, 0.72, 0, 1)',
      },
    },
  },
  // Variants, not `screens`: a height query there switches off Tailwind's
  // min-[...] and max-[...] variants. A width variant (sm:, lg:) wins over these.
  plugins: [
    plugin(({ addVariant }) => {
      addVariant('short', `@media ${SHORT_VIEWPORT}`)
      addVariant('stacked', `@media ${STACKED_VIEWPORT}`)
    }),
  ],
} satisfies Config
