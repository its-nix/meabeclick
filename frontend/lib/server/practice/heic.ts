/** HEIC to JPEG in WebAssembly: the prebuilt sharp cannot decode HEIC. */
import convert from 'heic-convert';

export async function heicToJpeg(bytes: Uint8Array): Promise<Uint8Array> {
  const out = await convert({ buffer: bytes, format: 'JPEG', quality: 0.9 });
  return new Uint8Array(out);
}
