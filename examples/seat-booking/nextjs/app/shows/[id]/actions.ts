"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";

export type BookingError = "sign_in_required" | "seat_not_found" | "show_started" | "seat_taken" | "unavailable";
export type BookingResult = { ok: true; label: string } | { ok: false; error: BookingError };

const BookingInput = z.object({ seatId: z.coerce.number().int().positive().max(2147483647) });

export async function bookSeat(_previous: BookingResult | null, form: FormData): Promise<BookingResult> {
  const input = BookingInput.safeParse({ seatId: form.get("seatId") });
  if (!input.success) return { ok: false, error: "seat_not_found" };

  try {
    const user = await currentUser();
    if (!user) return { ok: false, error: "sign_in_required" };

    const seat = await db.seat.findUnique({ where: { id: input.data.seatId }, include: { show: true } });
    if (!seat) return { ok: false, error: "seat_not_found" };
    if (seat.show.startsAt <= new Date()) return { ok: false, error: "show_started" };

    // The unique constraint decides the race. Checking for a booking first would not.
    await db.booking.create({ data: { seatId: seat.id, userId: user.id } });
    revalidatePath(`/shows/${seat.showId}`);
    return { ok: true, label: seat.label };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      revalidatePath("/shows/[id]", "page");
      return { ok: false, error: "seat_taken" };
    }
    console.error(error);
    return { ok: false, error: "unavailable" };
  }
}
