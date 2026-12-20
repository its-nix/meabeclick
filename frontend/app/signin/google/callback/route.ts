import { authHandlers } from "@/lib/server/auth/default-deps";

export const GET = (req: Request) => authHandlers().googleCallback(req);
