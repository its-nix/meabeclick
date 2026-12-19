// heic-convert 2.1.0 ships no types. Only the single-image form is used.
declare module "heic-convert" {
  export default function convert(o: { buffer: Uint8Array | ArrayBuffer; format: "JPEG" | "PNG"; quality?: number }): Promise<Uint8Array>;
}
