// GET /api/score?first=cat&second=lion → the game score from Jev.
import { askJev, normalizeWord, validWord } from "./_jev.mjs";

const json = (status, body, cache = "no-store") => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": cache },
});

export async function GET(request, { ask = askJev } = {}) {
  const url = new URL(request.url);
  const first = normalizeWord(url.searchParams.get("first")), second = normalizeWord(url.searchParams.get("second"));
  if (!validWord(first) || !validWord(second)) return json(400, { error: "Enter one English word of letters only in each field." });
  // The CDN keeps answers for a day, so repeated pairs do not call Jev again.
  const cache = "public, max-age=3600, s-maxage=86400";
  if (first === second) return json(200, { first, second, score: 100, identical: true }, cache);
  try {
    const [result] = await ask([[first, second]]);
    return json(200, { ...result, identical: false }, cache);
  } catch (error) {
    console.error("Score request failed:", error.message);
    const body = { error: error.status === 503 ? "Scoring is not configured." : "This pair could not be scored. Try again." };
    // Preview deployments sit behind Vercel Authentication, so they can show the upstream reason.
    if (process.env.VERCEL_ENV === "preview") body.detail = error.message;
    return json(error.status ?? 502, body);
  }
}
