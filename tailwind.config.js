/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{html,ts}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        accent: { DEFAULT: '#5372f0', hover: '#3a57e0' },
        canvas: '#f4f5f6',
        surface: { DEFAULT: '#1e1e2e', panel: '#252535', card: '#2d2d40' },
      },
    },
  },
  plugins: [],
};
