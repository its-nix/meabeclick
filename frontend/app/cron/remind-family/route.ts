import { cronHandlers } from "@/lib/server/cron/default-deps";

export const POST = (req: Request) => cronHandlers().remindFamily(req);
