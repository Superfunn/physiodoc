import { getBlockImageBinary } from "@/lib/exercise/media";
import { guardLocal } from "@/lib/http/local-request";

export async function GET(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const searchParams = new URL(request.url).searchParams;
  const blockId = searchParams.get("blockId") ?? "";
  const rawImg = searchParams.get("img") ?? searchParams.get("index") ?? "0";
  const imgIndex = Number.parseInt(rawImg, 10);
  if (!/^[a-f0-9]{16}$/.test(blockId) || !Number.isFinite(imgIndex) || imgIndex < 0) {
    return new Response(null, { status: 404 });
  }
  const found = await getBlockImageBinary(blockId, imgIndex);
  if (!found || !found.meta.webSupported) {
    return new Response(null, { status: 404 });
  }
  return new Response(new Uint8Array(found.body), {
    headers: {
      "Content-Type": found.meta.contentType,
      "Cache-Control": "public, max-age=86400",
    },
  });
}
