import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const globalForDb = globalThis as unknown as { db?: PrismaClient };

// The adapter drops the UTC offset of timestamptz values, so the connection itself must use UTC.
const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL, options: "-c timezone=UTC" });

export const db = globalForDb.db ?? new PrismaClient({ adapter });

// Hot reload would otherwise open a new connection pool on every change.
if (process.env.NODE_ENV !== "production") globalForDb.db = db;
