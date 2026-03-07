import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        // Base surfaces
        'mc-bg': '#f3f4f6',
        'mc-bg-secondary': '#ffffff',
        'mc-bg-tertiary': '#f3f4f6',
        'mc-sidebar': '#e8e6ff',
        'mc-border': '#e5e7eb',
        'mc-divider': 'rgba(17,24,39,0.08)',
        // Text hierarchy
        'mc-text': '#111827',
        'mc-text-secondary': '#4b5563',
        'mc-text-muted': '#6b7280',
        'mc-text-disabled': '#9ca3af',
        // Accent colors (canonical names — aliases below for convenience)
        'mc-accent': '#2563eb',
        'mc-accent-lavender': '#b7a9ff',
        'mc-success': '#22c55e',
        'mc-warning': '#f59e0b',
        'mc-danger': '#ef4444',
        // Aliases (map to canonical values above)
        'mc-lavender-accent': '#b7a9ff',
        'mc-accent-green': '#22c55e',
        'mc-accent-yellow': '#f59e0b',
        'mc-accent-red': '#ef4444',
        'mc-accent-purple': '#b7a9ff',
        'mc-accent-pink': '#b7a9ff',
        'mc-accent-cyan': '#2563eb',
      },
      fontFamily: {
        sans: ['Inter', 'Avenir Next', 'SF Pro Display', 'Segoe UI', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

export default config;
