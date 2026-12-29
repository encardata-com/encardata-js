// Cloudflare Worker that receives encardata webhooks (Pro plan).
import { parseWebhook, SignatureError } from "encardata";

export default {
  async fetch(request: Request, env: { ENCARDATA_WEBHOOK_SECRET: string }): Promise<Response> {
    if (request.method !== "POST") return new Response("ok");
    const raw = await request.text();
    try {
      const batch = await parseWebhook(env.ENCARDATA_WEBHOOK_SECRET, raw, request.headers.get("X-Encardata-Signature"));
      for (const e of batch.events) console.log(e.type, e.encar_id, e.car?.title);
      return new Response(null, { status: 204 });
    } catch (e) {
      if (e instanceof SignatureError) return new Response("bad signature", { status: 400 });
      throw e;
    }
  },
};
