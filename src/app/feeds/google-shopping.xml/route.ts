import { createHash, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { appUrl, env } from "@/lib/env";
import { getSettings } from "@/lib/settings";
import { availableFulfillments } from "@/lib/pricing";
import { isPaymentConfigured } from "@/lib/stripe";
import { isPublicHttpsUrl, renderFeed, toFeedItem, type FeedItem } from "@/lib/google-shopping";

/** Toujours calculé à la demande : prix et stocks lus en base au moment de la récupération. */
export const dynamic = "force-dynamic";

function tokenMatches(given: string | null, expected: string): boolean {
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Flux Google Merchant Center : /feeds/google-shopping.xml
 * Placé hors de /api, que robots.txt interdit aux robots (dont l'outil de récupération de Google).
 * Si GOOGLE_FEED_TOKEN est défini, l'URL doit contenir ?token=<valeur>.
 */
export async function GET(request: Request) {
  if (env.GOOGLE_FEED_TOKEN && !tokenMatches(new URL(request.url).searchParams.get("token"), env.GOOGLE_FEED_TOKEN)) {
    return new Response("Introuvable", { status: 404 });
  }
  // Des liens en http:// ou vers localhost seraient refusés par Google : on ne publie pas de flux incorrect.
  if (process.env.NODE_ENV === "production" && !isPublicHttpsUrl(appUrl)) {
    return new Response("Flux indisponible : APP_URL doit être l'adresse publique en https.", { status: 503 });
  }

  const [settings, products] = await Promise.all([
    getSettings(),
    db.product.findMany({
      // Seuls les produits publiés ; les brouillons (isActive = false) ne sont jamais lus
      where: { isActive: true, priceCents: { gt: 0 } },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        priceCents: true,
        compareAtPriceCents: true,
        netWeightGrams: true,
        stock: true,
        isActive: true,
        category: { select: { name: true } },
        images: { orderBy: { position: "asc" }, select: { storageKey: true } },
      },
    }),
  ]);

  const ctx = {
    appUrl,
    shopName: settings.shopName,
    orderingOpen: isPaymentConfigured() && availableFulfillments(settings).length > 0,
  };
  const items = products.map((p) => toFeedItem(p, ctx)).filter((i): i is FeedItem => i !== null);

  return new Response(renderFeed(items, ctx), {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
