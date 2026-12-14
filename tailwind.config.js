/** @type {import('tailwindcss').Config} */
// PropPulse design tokens. Keep in sync with src/lib/theme.ts (charts and inline styles).
//
// The legacy token names (obsidian, carbon, volt, cyan, coral, violet) are kept as aliases so
// existing class names keep compiling; they now resolve to the refined palette.
const palette = {
  ink: '#080D16', // app background
  surface: '#111A28', // cards
  elevated: '#182437', // raised cards, popovers
  accent: '#A3F76B', // primary accent: key actions, selected state, hits
  teal: '#36D6C3', // secondary accent: info, unders, lines
  pos: '#4ADE80', // positive deltas, +EV
  neg: '#FB7185', // negative deltas, misses
  warn: '#FBBF24', // demo / stale / caution
  muted: '#94A3B8', // secondary text
  text: '#F8FAFC', // primary text
};

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ...palette,
        obsidian: palette.ink,
        carbon: palette.surface,
        volt: palette.accent,
        coral: palette.neg,
        cyan: { DEFAULT: palette.teal },
        violet: { DEFAULT: '#8B95F0' },
        line: 'rgba(255,255,255,0.08)',
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['"Space Grotesk Variable"', '"Inter Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        bento: '28px',
      },
      boxShadow: {
        bento: '0 1px 0 0 rgba(255,255,255,0.05) inset, 0 20px 40px -24px rgba(0,0,0,0.75)',
        pop: '0 1px 0 0 rgba(255,255,255,0.06) inset, 0 24px 60px -20px rgba(0,0,0,0.85)',
        volt: '0 6px 18px -8px rgba(163,247,107,0.45)',
        'volt-lg': '0 8px 24px -8px rgba(163,247,107,0.55)',
        violet: '0 6px 18px -8px rgba(139,149,240,0.45)',
        cyan: '0 6px 18px -8px rgba(54,214,195,0.45)',
      },
      keyframes: {
        floatIn: {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        breathe: {
          '0%, 100%': { opacity: '0.55' },
          '50%': { opacity: '1' },
        },
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        paletteIn: {
          '0%': { opacity: '0', transform: 'translateY(-8px) scale(0.98)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        sheetIn: {
          '0%': { opacity: '0', transform: 'translateY(16px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        viewIn: {
          '0%': { opacity: '0', transform: 'translateY(10px) scale(0.995)' },
          '100%': { opacity: '1', transform: 'none' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-400px 0' },
          '100%': { backgroundPosition: '400px 0' },
        },
      },
      animation: {
        'float-in': 'floatIn 360ms cubic-bezier(0.22, 1, 0.36, 1) both',
        breathe: 'breathe 2.2s ease-in-out infinite',
        'fade-in': 'fadeIn 180ms ease-out both',
        'palette-in': 'paletteIn 220ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'sheet-in': 'sheetIn 260ms cubic-bezier(0.22, 1, 0.36, 1) both',
        shimmer: 'shimmer 1.4s linear infinite',
        // screen change: quick rise + fade, like a native tab / push transition
        'view-in': 'viewIn 280ms cubic-bezier(0.22, 1, 0.36, 1) both',
      },
    },
  },
  plugins: [],
};
