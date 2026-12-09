/** @type {import('tailwindcss').Config} */
const withAlpha = (variable) => `rgb(var(${variable}) / <alpha-value>)`;

export default {
  // `dark:` utilities follow the theme engine's attribute, not the OS media query.
  darkMode: ['selector', '[data-theme="dark"]'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Vazirmatn', 'system-ui', 'Segoe UI', 'Tahoma', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      colors: {
        // Design tokens — UX_Principles_Design_System_v1.0.md §4, now driven by
        // the seasonal palettes in src/theme/palettes.css. Every utility class
        // (bg-ink-50, text-primary-600, bg-white, …) follows the active
        // theme + season without touching component code.
        primary: {
          50: withAlpha('--primary-50'),
          100: withAlpha('--primary-100'),
          200: withAlpha('--primary-200'),
          300: withAlpha('--primary-300'),
          400: withAlpha('--primary-400'),
          500: withAlpha('--primary-500'),
          600: withAlpha('--primary-600'),
          700: withAlpha('--primary-700'),
          800: withAlpha('--primary-800'),
          900: withAlpha('--primary-900'),
        },
        ink: {
          50: withAlpha('--ink-50'),
          100: withAlpha('--ink-100'),
          200: withAlpha('--ink-200'),
          300: withAlpha('--ink-300'),
          400: withAlpha('--ink-400'),
          500: withAlpha('--ink-500'),
          600: withAlpha('--ink-600'),
          700: withAlpha('--ink-700'),
          800: withAlpha('--ink-800'),
          900: withAlpha('--ink-900'),
        },
        accent: withAlpha('--accent'),
        success: withAlpha('--success'),
        warning: withAlpha('--warning'),
        danger: withAlpha('--danger'),
        info: withAlpha('--info'),
        // `white` doubles as the surface token so dark mode flips it too.
        white: withAlpha('--surface'),
        surface: withAlpha('--surface'),
        canvas: withAlpha('--canvas'),
      },
      boxShadow: {
        card: '0 1px 2px rgba(16, 24, 40, 0.05), 0 1px 3px rgba(16, 24, 40, 0.08)',
        panel: '0 12px 40px rgba(16, 24, 40, 0.16)',
      },
      borderRadius: {
        xl: '12px',
        '2xl': '16px',
      },
    },
  },
  plugins: [],
};
