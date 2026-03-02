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
        'mc-bg': '#f5f7fb',
        'mc-bg-secondary': '#ffffff',
        'mc-bg-tertiary': '#eef2f8',
        'mc-border': '#d8e0ee',
        'mc-text': '#152238',
        'mc-text-secondary': '#5f6f8c',
        'mc-accent': '#3d69f5',
        'mc-accent-green': '#22b36b',
        'mc-accent-yellow': '#d79b1f',
        'mc-accent-red': '#de5d63',
        'mc-accent-purple': '#7b61ff',
        'mc-accent-pink': '#c875f4',
        'mc-accent-cyan': '#249bcf',
      },
      fontFamily: {
        sans: ['Avenir Next', 'SF Pro Display', 'Segoe UI', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

export default config;
