/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        void: '#05080d',
        hull: {
          900: '#0a0f17',
          800: '#0f1622',
          700: '#162030',
          600: '#1f2c40',
        },
        aura: '#22d3ee',
        isk: '#f59e0b',
        ok: '#34d399',
        warn: '#fbbf24',
        alert: '#f87171',
      },
      fontFamily: {
        mono: ['"JetBrains Mono"', '"Fira Code"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
        hud: ['"Rajdhani"', '"Segoe UI"', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 0 0 1px rgba(34,211,238,0.25), 0 0 24px -6px rgba(34,211,238,0.35)',
        'glow-ok': '0 0 0 1px rgba(52,211,153,0.35), 0 0 24px -6px rgba(52,211,153,0.5)',
      },
      keyframes: {
        flash: {
          '0%': { backgroundColor: 'rgba(52,211,153,0.25)' },
          '100%': { backgroundColor: 'transparent' },
        },
        rise: {
          '0%': { opacity: '0', transform: 'translateY(4px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        flash: 'flash 1.2s ease-out',
        rise: 'rise 0.25s ease-out',
      },
    },
  },
  plugins: [],
};
