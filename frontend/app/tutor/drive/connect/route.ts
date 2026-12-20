import { driveHandlers } from "@/lib/server/drive/default-deps";

export const POST = (req: Request) => driveHandlers().connect(req);
