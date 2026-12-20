import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// Prisma 7 ne charge plus automatiquement le fichier .env
if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // Migrations : connexion directe (sans pooler) si disponible, comme chez Neon
    url: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL,
  },
});
