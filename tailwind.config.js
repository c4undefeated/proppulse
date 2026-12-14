/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: '#090B10',
        carbon: '#121621',
        volt: '#BBFF00',
        coral: '#FF4D6D',
        violet: { DEFAULT: '#8B5CF6' },
        cyan: { DEFAULT: '#00E5FF' },
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['"Space Grotesk Variable"', '"Inter Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        bento: '24px',
      },
      boxShadow: {
        bento: '0 1px 0 0 rgba(255,255,255,0.06) inset, 0 24px 48px -24px rgba(0,0,0,0.7), 0 8px 24px -12px rgba(0,0,0,0.5)',
        volt: '0 0 15px rgba(187,255,0,0.25)',
        'volt-lg': '0 0 28px rgba(187,255,0,0.35)',
        violet: '0 0 18px rgba(139,92,246,0.35)',
        cyan: '0 0 18px rgba(0,229,255,0.3)',
      },
      keyframes: {
        pulseWave: {
          '0%': { strokeDashoffset: '120' },
          '100%': { strokeDashoffset: '0' },
        },
        floatIn: {
          '0%': { opacity: '0', transform: 'translateY(8px) scale(0.98)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' },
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
          '0%': { opacity: '0', transform: 'translateY(-10px) scale(0.97)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
      },
      animation: {
        'pulse-wave': 'pulseWave 2.4s ease-in-out infinite alternate',
        'float-in': 'floatIn 420ms cubic-bezier(0.22, 1, 0.36, 1) both',
        breathe: 'breathe 2.2s ease-in-out infinite',
        'fade-in': 'fadeIn 180ms ease-out both',
        'palette-in': 'paletteIn 260ms cubic-bezier(0.34, 1.56, 0.64, 1) both',
      },
    },
  },
  plugins: [],
};
