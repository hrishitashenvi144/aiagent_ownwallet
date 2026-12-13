/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}"
  ],
  theme: {
    extend: {
      colors: {
        background: "var(--bg)",
        surface: "var(--surface)",
        "surface-muted": "var(--surface-muted)",
        foreground: "var(--text)",
        muted: "var(--muted)",
        border: "var(--border)",
        "border-hover": "var(--border-hover)",
        accent: "var(--accent)",
        "accent-hover": "var(--accent-hover)",
        "accent-soft": "var(--accent-soft)",
        backdrop: "var(--backdrop)",
        success: "var(--status-success)",
        "success-soft": "var(--status-success-bg)",
        "success-border": "var(--status-success-border)",
        warning: "var(--status-warning)",
        "warning-soft": "var(--status-warning-bg)",
        "warning-border": "var(--status-warning-border)",
        danger: "var(--status-danger)",
        "danger-soft": "var(--status-danger-bg)",
        "danger-border": "var(--status-danger-border)"
      },
      borderRadius: {
        lg: "8px"
      }
    }
  },
  plugins: []
};