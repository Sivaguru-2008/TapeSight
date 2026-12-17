/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#F4F6F9",
        card: "#FFFFFF",
        elevated: "#F8FAFC",
        pill: "#F1F5F9",
        hair: "#E2E8F0",
        delta: "#1D4ED8",
        brand: "#EA580C",
        mint: { DEFAULT: "#059669", tint: "#ECFDF5" },
        rose: { DEFAULT: "#DC2626", tint: "#FEF2F2" },
        cyan: { DEFAULT: "#0284C7", tint: "#F0F9FF" },
        amber: { DEFAULT: "#D97706", tint: "#FFFBEB" },
      },
      fontFamily: {
        sans: ["Inter", "Segoe UI", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "Consolas", "ui-monospace", "monospace"],
      },
      boxShadow: {
        card: "0 1px 3px rgba(15, 23, 42, 0.05), 0 1px 2px rgba(15, 23, 42, 0.03)",
      },
    },
  },
  plugins: [],
};
