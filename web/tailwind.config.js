/** @type {import('tailwindcss').Config} */
export default {
  content: { relative: true, files: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'] },
  theme: {
    extend: {
      colors: {
        canvas: '#141414',
        surface: '#1E1E1F',
        card: '#19191B',
        elevated: '#232326',
        cyanGlow: '#38BDF8',
      },
      fontFamily: {
        sans: [
          '"PingFang SC"',
          '"HarmonyOS Sans SC"',
          '"Microsoft YaHei UI"',
          '"Microsoft YaHei"',
          'Inter',
          'system-ui',
          '-apple-system',
          'sans-serif',
        ],
      },
      boxShadow: {
        floating: '0 20px 50px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.08)',
        nodeSelected: '0 0 0 1.5px rgba(255, 255, 255, 0.8), 0 18px 42px rgba(0, 0, 0, 0.55)',
      },
    },
  },
  plugins: [],
};
