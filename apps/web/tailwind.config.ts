import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // 宝探し=夜の探検+金のアクセント
        ink: '#171512',
        parchment: '#f7f3ea',
        gold: { DEFAULT: '#b8860b', light: '#d4a833' },
      },
    },
  },
  plugins: [],
};

export default config;
