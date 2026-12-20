import { pageHandlers } from "@/lib/server/pages/default-deps";

export const POST = (req: Request) => pageHandlers().saveCalendar(req);
