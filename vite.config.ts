import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// https://vite.dev/config/
const telegramApiPort = Number(process.env.TELEGRAM_API_PORT ?? 8787);
const telegramApiProxy = {
  '/api': {
    target: `http://127.0.0.1:${telegramApiPort}`,
    changeOrigin: true,
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  server: {
    host: '0.0.0.0',
    allowedHosts: true,
    proxy: telegramApiProxy,
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: true,
    proxy: telegramApiProxy,
  },
});
