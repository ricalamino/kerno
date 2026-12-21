import { notFound } from "next/navigation";
import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { SeatMap } from "./seat-map";

const ShowId = z.coerce.number().int().positive().max(2147483647);

export default async function ShowPage({ params }: { params: Promise<{ id: string }> }) {
  const showId = ShowId.safeParse((await params).id);
  if (!showId.success) notFound();

  const [user, show] = await Promise.all([
    currentUser(),
    db.show.findUnique({
      where: { id: showId.data },
      include: { seats: { orderBy: { label: "asc" }, include: { booking: true } } },
    }),
  ]);
  if (!show) notFound();

  return (
    <main>
      <h1>{show.title}</h1>
      <SeatMap
        seats={show.seats.map(({ id, label, booking }) => ({
          id,
          label,
          status: !booking ? "free" : booking.userId === user?.id ? "yours" : "taken",
        }))}
      />
    </main>
  );
}
