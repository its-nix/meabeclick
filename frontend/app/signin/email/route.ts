import { authHandlers } from "@/lib/server/auth/default-deps";

export const POST = (req: Request) => authHandlers().requestEmailLink(req);
