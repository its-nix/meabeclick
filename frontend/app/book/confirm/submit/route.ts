import { bookingHandlers } from "@/lib/server/booking/default-deps";

export const POST = (req: Request) => bookingHandlers().confirm(req);
