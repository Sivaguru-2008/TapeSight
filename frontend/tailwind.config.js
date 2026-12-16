/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#0A0F1C",
        card: "#121A2D",
        pill: "#19243D",
        hair: "#273552",
        delta: "#F97316",
        mint: { DEFAULT: "#10B981", tint: "#0D2C2A" },
        rose: { DEFAULT: "#F43F5E", tint: "#33131F" },
        cyan: { DEFAULT: "#38BDF8", tint: "#0E2538" },
      },
      fontFamily: {
        sans: ["Inter", "Segoe UI", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "Consolas", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};
