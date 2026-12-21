"use client";

import { useActionState } from "react";
import { bookSeat, type BookingError } from "./actions";
import styles from "./seat-map.module.css";

export interface SeatView {
  id: number;
  label: string;
  status: "free" | "taken" | "yours";
}

const MESSAGES: Record<BookingError, string> = {
  sign_in_required: "Sign in to book a seat.",
  seat_not_found: "This seat does not exist.",
  show_started: "This show has already started.",
  seat_taken: "Seat taken. Pick another one.",
  unavailable: "Booking is unavailable. Try again.",
};

export function SeatMap({ seats }: { seats: SeatView[] }) {
  const [result, action, pending] = useActionState(bookSeat, null);

  return (
    <form action={action}>
      <p role="status">{result && (result.ok ? `Seat ${result.label} is yours.` : MESSAGES[result.error])}</p>
      <div className={styles.grid}>
        {seats.map((seat) => (
          <button
            key={seat.id}
            name="seatId"
            value={seat.id}
            className={styles[seat.status]}
            disabled={pending || seat.status !== "free"}
          >
            {seat.label} ({seat.status})
          </button>
        ))}
      </div>
    </form>
  );
}
