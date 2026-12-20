import { practiceHandlers } from "@/lib/server/practice/default-deps";

export const POST = async (req: Request, { params }: { params: Promise<{ item: string }> }) =>
  practiceHandlers().saveHomework(req, (await params).item);
