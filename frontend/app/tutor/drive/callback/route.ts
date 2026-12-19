import { driveHandlers } from "@/lib/server/drive/default-deps";

export const GET = (req: Request) => driveHandlers().callback(req);
