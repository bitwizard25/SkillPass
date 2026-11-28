import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/common/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url:
      process.env.WORKFLOW_DATABASE_URL ??
      "postgresql://skillpass:skillpass@localhost:5432/workflow_db",
  },
});
