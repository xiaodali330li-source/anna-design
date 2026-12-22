import type { Config } from "tailwindcss";

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: ["class", '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        ink: "#1c1a24",
        graphite: "#3d3950",
        muted: "#7a7590",
        accent: "#7c5cff",
        accentDeep: "#5b3fe0",
        paper: "#f7f6fb",
      },
      boxShadow: {
        soft: "0 12px 36px rgba(60, 48, 110, .12)",
      },
    },
  },
  plugins: [],
} satisfies Config;
