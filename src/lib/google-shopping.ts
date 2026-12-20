/**
 * Flux produits Google Merchant Center (RSS 2.0 + espace de noms g:).
 * Fonctions pures, sans accès à la base : la sélection des produits est faite par la route.
 *
 * Règles :
 * - aucune donnée inventée : un attribut absent en base n'est pas émis (pas de marque, GTIN ni MPN) ;
 * - un produit sans description ou sans photo est exclu (attributs obligatoires chez Google) ;
 * - « in_stock » uniquement si le produit est réellement achetable (stock > 0 et commande en ligne ouverte).
 */

export type FeedProduct = {
  id: string;
  name: string;
  slug: string;
  description: string;
  priceCents: number;
  compareAtPriceCents: number | null;
  netWeightGrams: number | null;
  stock: number;
  isActive: boolean;
  category: { name: string } | null;
  images: { storageKey: string }[];
};

export type FeedContext = {
  appUrl: string;
  shopName: string;
  /** Paiement configuré ET au moins un mode de remise (retrait ou livraison tarifée) actif */
  orderingOpen: boolean;
};

export type FeedExclusion = "inactive" | "no_description" | "no_image" | "invalid_price";

export type FeedItem = {
  id: string;
  title: string;
  description: string;
  link: string;
  imageLink: string;
  additionalImageLinks: string[];
  availability: "in_stock" | "out_of_stock";
  price: string;
  salePrice: string | null;
  productType: string | null;
  unitPricingMeasure: string | null;
};

const MAX_ADDITIONAL_IMAGES = 10;

/** Supprime les caractères interdits en XML 1.0 puis échappe les caractères spéciaux. */
export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Format exigé par Google : « 4.90 EUR ». */
export function formatFeedPrice(cents: number): string {
  return `${(cents / 100).toFixed(2)} EUR`;
}

export function productUrl(appUrl: string, slug: string): string {
  return `${appUrl}/produit/${encodeURIComponent(slug)}`;
}

export function imageUrl(appUrl: string, storageKey: string): string {
  return `${appUrl}/media/${storageKey.split("/").map(encodeURIComponent).join("/")}`;
}

export function exclusionReason(p: FeedProduct): FeedExclusion | null {
  if (!p.isActive) return "inactive";
  if (!Number.isInteger(p.priceCents) || p.priceCents <= 0) return "invalid_price";
  if (!p.description.trim()) return "no_description";
  if (p.images.length === 0) return "no_image";
  return null;
}

export function toFeedItem(p: FeedProduct, ctx: FeedContext): FeedItem | null {
  if (exclusionReason(p)) return null;
  // Promotion réelle uniquement : ancien prix saisi et supérieur au prix actuel (même règle que le site)
  const onSale = p.compareAtPriceCents != null && p.compareAtPriceCents > p.priceCents;
  return {
    id: p.id,
    title: p.name.trim().slice(0, 150),
    description: p.description.trim().slice(0, 5000),
    link: productUrl(ctx.appUrl, p.slug),
    imageLink: imageUrl(ctx.appUrl, p.images[0].storageKey),
    additionalImageLinks: p.images.slice(1, 1 + MAX_ADDITIONAL_IMAGES).map((i) => imageUrl(ctx.appUrl, i.storageKey)),
    availability: ctx.orderingOpen && p.stock > 0 ? "in_stock" : "out_of_stock",
    price: formatFeedPrice(onSale ? p.compareAtPriceCents! : p.priceCents),
    salePrice: onSale ? formatFeedPrice(p.priceCents) : null,
    productType: p.category?.name.trim() || null,
    unitPricingMeasure: p.netWeightGrams != null && p.netWeightGrams > 0 ? `${p.netWeightGrams}g` : null,
  };
}

function tag(name: string, value: string | null | undefined): string {
  return value ? `      <${name}>${escapeXml(value)}</${name}>\n` : "";
}

export function renderFeed(items: FeedItem[], ctx: FeedContext): string {
  const body = items
    .map(
      (i) =>
        "    <item>\n" +
        tag("g:id", i.id) +
        tag("g:title", i.title) +
        tag("g:description", i.description) +
        tag("g:link", i.link) +
        tag("g:image_link", i.imageLink) +
        i.additionalImageLinks.map((u) => tag("g:additional_image_link", u)).join("") +
        tag("g:availability", i.availability) +
        tag("g:price", i.price) +
        tag("g:sale_price", i.salePrice) +
        tag("g:product_type", i.productType) +
        (i.unitPricingMeasure ? tag("g:unit_pricing_measure", i.unitPricingMeasure) + tag("g:unit_pricing_base_measure", "100g") : "") +
        "    </item>\n",
    )
    .join("");
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n' +
    "  <channel>\n" +
    `    <title>${escapeXml(ctx.shopName)}</title>\n` +
    `    <link>${escapeXml(ctx.appUrl)}</link>\n` +
    `    <description>${escapeXml(`Catalogue ${ctx.shopName}`)}</description>\n` +
    body +
    "  </channel>\n" +
    "</rss>\n"
  );
}

/** Le flux n'est servi en production que si l'URL publique est en HTTPS et n'est pas locale. */
export function isPublicHttpsUrl(appUrl: string): boolean {
  try {
    const u = new URL(appUrl);
    return u.protocol === "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}
