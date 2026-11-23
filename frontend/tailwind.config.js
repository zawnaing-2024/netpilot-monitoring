/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#f3f4f6",
        panel: "#ffffff",
        panel2: "#f7f8fa",
        line: "#e2e5ea",
        accent: "#1d4ed8",
        primary: "#111827",
        // The console is light. These scales are intentionally ordered the other
        // way round so the existing utility classes keep their meaning:
        // slate-200 is the strongest text, slate-600 is the faintest.
        white: "#0f172a",
        slate: {
          50: "#0b1220",
          100: "#111827",
          200: "#1f2937",
          300: "#374151",
          400: "#3f4754",
          500: "#626b7a",
          600: "#767f8c",
          700: "#d6dae1",
          800: "#e4e7ec",
          900: "#f1f3f6",
          950: "#ffffff",
        },
        emerald: {
          50: "#ecfdf5",
          100: "#d1fae5",
          200: "#065f46",
          300: "#047857",
          400: "#059669",
          500: "#10b981",
          600: "#059669",
          700: "#047857",
          800: "#065f46",
          900: "#064e3b",
          950: "#022c22",
        },
        cyan: {
          100: "#155e75",
          200: "#155e75",
          300: "#0e7490",
          400: "#0891b2",
          500: "#06b6d4",
        },
        rose: {
          200: "#991b1b",
          300: "#b91c1c",
          400: "#dc2626",
          500: "#ef4444",
        },
        amber: {
          300: "#b45309",
          400: "#d97706",
          500: "#f59e0b",
        },
      },
      fontFamily: {
        sans: ["Inter", "SF Pro Text", "Segoe UI", "system-ui", "-apple-system", "sans-serif"],
        mono: ["JetBrains Mono", "SFMono-Regular", "ui-monospace", "Menlo", "monospace"],
      },
      boxShadow: {
        card: "0 1px 2px rgba(16, 24, 40, 0.04)",
      },
      keyframes: {
        "fade-in": {
          from: { opacity: "0", transform: "translateY(2px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        "fade-in": "fade-in 140ms ease-out",
      },
    },
  },
  plugins: [],
};
