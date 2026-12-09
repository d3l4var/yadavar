/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Vazirmatn', 'system-ui', 'Segoe UI', 'Tahoma', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      colors: {
        // Design tokens — UX_Principles_Design_System_v1.0.md §4
        primary: {
          50: '#eef5fd',
          100: '#d9e9fb',
          200: '#b9d6f7',
          300: '#8fbcef',
          400: '#6BA5E8',
          500: '#4A90E2',
          600: '#357ABD',
          700: '#2b64a0',
          800: '#245384',
          900: '#1f456d',
        },
        ink: {
          50: '#FAFAFA',
          100: '#F3F4F6',
          200: '#E5E7EB',
          300: '#D1D5DB',
          400: '#9CA3AF',
          500: '#6B7280',
          600: '#4B5563',
          700: '#374151',
          800: '#1F2937',
          900: '#111827',
        },
        success: '#10B981',
        warning: '#F59E0B',
        danger: '#EF4444',
        info: '#3B82F6',
        surface: '#FFFFFF',
        canvas: '#FAFAFA',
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
