import { isIP } from "node:net";
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";

type ApiRuntime = {
  startApiRuntime(): Promise<unknown>;
  handleApiRequest(request: Request, address: string, origin: string): Promise<Response>;
};

export function getApiRuntime(): ApiRuntime | undefined {
  const entry = process.env.MEABECLICK_NEXT_API_ENTRY;
  if (!entry) return;
  if (!isAbsolute(entry)) throw new Error("MEABECLICK_NEXT_API_ENTRY must be an absolute path");
  return createRequire(entry)(entry) as ApiRuntime;
}

export function apiOrigin(request: Request) {
  return new URL(process.env.ORIGIN ?? request.url).origin;
}

export function apiAddress(request: Request) {
  const header = process.env.ADDRESS_HEADER;
  if (!header) return "127.0.0.1";
  const addresses = (request.headers.get(header) ?? "").split(",");
  const depth = header.toLowerCase() === "x-forwarded-for" ? Number(process.env.XFF_DEPTH ?? 1) : 1;
  const address = addresses.at(-depth)?.trim();
  if (depth > 0 && address && isIP(address)) return address;
  return "127.0.0.1";
}

export async function dispatchApiRequest(request: Request) {
  const api = getApiRuntime();
  if (!api) return Response.json({ message: "Not Found" }, { status: 404 });
  return api.handleApiRequest(request, apiAddress(request), apiOrigin(request));
}
