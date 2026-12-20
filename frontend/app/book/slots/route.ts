import { bookingHandlers } from "@/lib/server/booking/default-deps";

export const GET = (req: Request) => bookingHandlers().slots(req);
