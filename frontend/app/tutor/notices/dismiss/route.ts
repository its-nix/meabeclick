import { practiceHandlers } from "@/lib/server/practice/default-deps";

export const POST = (req: Request) => practiceHandlers().dismissNotice(req);
