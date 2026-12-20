import { practiceHandlers } from "@/lib/server/practice/default-deps";

export const POST = async (req: Request, { params }: { params: Promise<{ item: string }> }) =>
  practiceHandlers().dismissHomework(req, (await params).item);
