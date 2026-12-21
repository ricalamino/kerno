"use client";

export default function ShowError({ reset }: { reset: () => void }) {
  return (
    <main>
      <h1>This show is unavailable</h1>
      <button onClick={reset}>Try again</button>
    </main>
  );
}
