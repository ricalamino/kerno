import { cookies } from "next/headers";
import type { User } from "@/generated/prisma/client";
import { db } from "@/lib/db";

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get("session")?.value;
  if (!token) return null;
  const session = await db.session.findUnique({ where: { token }, include: { user: true } });
  if (!session || session.expiresAt <= new Date()) return null;
  return session.user;
}
