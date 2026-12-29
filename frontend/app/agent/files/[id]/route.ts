import { agentHandlers } from "@/lib/server/agent/default-deps";

export const GET = async (req: Request, { params }: { params: Promise<{ id: string }> }) =>
  agentHandlers().file(req, (await params).id);
