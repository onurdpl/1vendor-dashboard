import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';
const backendEnvPath = fileURLToPath(new URL('./.env', import.meta.url));
if (existsSync(backendEnvPath)) loadEnvFile(backendEnvPath);
export default defineConfig({schema:'prisma/schema.prisma',migrations:{path:'prisma/migrations',seed:'tsx prisma/seed.ts'},datasource:{url:process.env.DATABASE_URL}});
