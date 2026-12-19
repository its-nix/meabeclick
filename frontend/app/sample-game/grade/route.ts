import { sampleGameHandlers } from "@/lib/server/sample-game/default-deps";

export const GET = (req: Request) => sampleGameHandlers().open(req);
export const POST = (req: Request) => sampleGameHandlers().act(req);
