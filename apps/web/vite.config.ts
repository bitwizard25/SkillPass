import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const workflow = env.VITE_WORKFLOW_URL || "http://localhost:4001";
  const issuance = env.VITE_ISSUANCE_URL || "http://localhost:4002";
  const verification = env.VITE_VERIFICATION_URL || "http://localhost:4003";
  const notification = env.VITE_NOTIFICATION_URL || "http://localhost:4004";
  const mockProviders = env.VITE_MOCK_PROVIDERS_URL || "http://localhost:4010";

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        "/health/workflow": {
          target: workflow,
          changeOrigin: true,
          rewrite: () => "/health",
        },
        "/health/issuance": {
          target: issuance,
          changeOrigin: true,
          rewrite: () => "/health",
        },
        "/health/verification": {
          target: verification,
          changeOrigin: true,
          rewrite: () => "/health",
        },
        "/health/notification": {
          target: notification,
          changeOrigin: true,
          rewrite: () => "/health",
        },
        "/health/mock-providers": {
          target: mockProviders,
          changeOrigin: true,
          rewrite: () => "/health",
        },
        "/api/v1/verify": {
          target: verification,
          changeOrigin: true,
        },
        "/api/v1/partner/verify": {
          target: verification,
          changeOrigin: true,
        },
        "/verification/internal/rebuild": {
          target: verification,
          changeOrigin: true,
          rewrite: () => "/internal/rebuild",
        },
        "/issuance": {
          target: issuance,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/issuance/, ""),
        },
        "/api/v1": {
          target: workflow,
          changeOrigin: true,
        },
        "/chaos": {
          target: mockProviders,
          changeOrigin: true,
          bypass(req) {
            const accept = req.headers.accept;
            const header = Array.isArray(accept) ? accept.join(",") : (accept ?? "");
            if (header.includes("text/html")) return "/index.html";
          },
        },
        "/mock": {
          target: mockProviders,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/mock/, ""),
        },
      },
    },
  };
});
