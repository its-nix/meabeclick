import { agentHandlers } from "@/lib/server/agent/default-deps";

export const POST = (req: Request) => agentHandlers().backup(req);
