import { practiceHandlers } from "@/lib/server/practice/default-deps";

export const POST = async (req: Request, { params }: { params: Promise<{ assignment: string }> }) =>
  practiceHandlers().startPlay(req, (await params).assignment);
