import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['var(--font-geist-sans)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-geist-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        desk: {
          bg: '#080A0D',
          panel: '#0D1016',
          elevated: '#121720',
          hover: '#171D28',
          border: '#1E2532',
          borderStrong: '#2A3446',
          text: '#E6EAF2',
          muted: '#8B95A7',
          dim: '#596375',
          accent: '#22B8CF',
          up: '#10B981',
          down: '#F43F5E',
          warn: '#F59E0B',
        },
      },
    },
  },
  plugins: [],
};

export default config;
