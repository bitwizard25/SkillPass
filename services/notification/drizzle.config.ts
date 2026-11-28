import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/common/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url:
      process.env.NOTIFICATION_DATABASE_URL ??
      "postgresql://skillpass:skillpass@localhost:5432/notification_db",
  },
});
