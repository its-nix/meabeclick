// Booking, cancellation and move all share the same per-occurrence order.
// Register every id in a series before starting calendar/email delivery.
const inFlight = new Map<number, Promise<unknown>>();

export async function withBookingSideEffects<T>(ids: number[], work: () => Promise<T>): Promise<T> {
  const previous = ids.map(id => inFlight.get(id));
  const current = Promise.allSettled(previous).then(work);
  for (const id of ids) inFlight.set(id, current);
  try {
    return await current;
  } finally {
    for (const id of ids) {
      if (inFlight.get(id) === current) inFlight.delete(id);
    }
  }
}
