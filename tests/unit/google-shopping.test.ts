import { describe, expect, it } from "vitest";
import { escapeXml, exclusionReason, formatFeedPrice, isPublicHttpsUrl, renderFeed, toFeedItem, type FeedProduct } from "@/lib/google-shopping";

const ctx = { appUrl: "https://www.exemple.fr", shopName: "AKN Confiserie 90", orderingOpen: true };
const product = (over: Partial<FeedProduct> = {}): FeedProduct => ({
  id: "p1",
  name: "Fraises Tagada",
  slug: "fraises-tagada",
  description: "Bonbons gélifiés à la fraise.",
  priceCents: 490,
  compareAtPriceCents: null,
  netWeightGrams: 200,
  stock: 12,
  isActive: true,
  category: { name: "Bonbons" },
  images: [{ storageKey: "products/a.webp" }, { storageKey: "products/b.jpg" }],
  ...over,
});

describe("toFeedItem", () => {
  it("construit les attributs à partir des seules données en base", () => {
    expect(toFeedItem(product(), ctx)).toEqual({
      id: "p1",
      title: "Fraises Tagada",
      description: "Bonbons gélifiés à la fraise.",
      link: "https://www.exemple.fr/produit/fraises-tagada",
      imageLink: "https://www.exemple.fr/media/products/a.webp",
      additionalImageLinks: ["https://www.exemple.fr/media/products/b.jpg"],
      availability: "in_stock",
      price: "4.90 EUR",
      salePrice: null,
      productType: "Bonbons",
      unitPricingMeasure: "200g",
    });
  });

  it("exclut brouillons, produits sans description, sans photo ou sans prix", () => {
    expect(toFeedItem(product({ isActive: false }), ctx)).toBeNull();
    expect(exclusionReason(product({ isActive: false }))).toBe("inactive");
    expect(exclusionReason(product({ description: "   " }))).toBe("no_description");
    expect(exclusionReason(product({ images: [] }))).toBe("no_image");
    expect(exclusionReason(product({ priceCents: 0 }))).toBe("invalid_price");
  });

  it("n'affiche jamais disponible un produit sans stock ou non commandable", () => {
    expect(toFeedItem(product({ stock: 0 }), ctx)!.availability).toBe("out_of_stock");
    expect(toFeedItem(product({ stock: -1 }), ctx)!.availability).toBe("out_of_stock");
    expect(toFeedItem(product(), { ...ctx, orderingOpen: false })!.availability).toBe("out_of_stock");
  });

  it("n'émet un prix soldé que pour une vraie promotion", () => {
    const promo = toFeedItem(product({ compareAtPriceCents: 590 }), ctx)!;
    expect(promo).toMatchObject({ price: "5.90 EUR", salePrice: "4.90 EUR" });
    const notPromo = toFeedItem(product({ compareAtPriceCents: 400 }), ctx)!;
    expect(notPromo).toMatchObject({ price: "4.90 EUR", salePrice: null });
  });

  it("n'invente ni catégorie ni mesure absentes", () => {
    const i = toFeedItem(product({ category: null, netWeightGrams: null }), ctx)!;
    expect(i.productType).toBeNull();
    expect(i.unitPricingMeasure).toBeNull();
  });
});

describe("renderFeed", () => {
  it("échappe le contenu et n'émet aucun identifiant inventé", () => {
    const xml = renderFeed([toFeedItem(product({ name: "Sucettes <cœur> & co", compareAtPriceCents: 590 }), ctx)!], ctx);
    expect(xml).toContain('<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">');
    expect(xml).toContain("<g:title>Sucettes &lt;cœur&gt; &amp; co</g:title>");
    expect(xml).toContain("<g:sale_price>4.90 EUR</g:sale_price>");
    expect(xml).toContain("<g:unit_pricing_base_measure>100g</g:unit_pricing_base_measure>");
    for (const t of ["g:brand", "g:gtin", "g:mpn", "g:identifier_exists", "g:condition"]) expect(xml).not.toContain(`<${t}>`);
  });

  it("produit un flux vide valide sans produit", () => {
    expect(renderFeed([], ctx)).toMatch(/<channel>[\s\S]*<\/channel>/);
  });
});

describe("utilitaires", () => {
  it("formate le prix au format Google", () => {
    expect(formatFeedPrice(1234)).toBe("12.34 EUR");
    expect(formatFeedPrice(5)).toBe("0.05 EUR");
  });
  it("retire les caractères interdits en XML", () => {
    expect(escapeXml("a\u0001b\u000Bc")).toBe("abc");
  });
  it("exige une URL publique en https", () => {
    expect(isPublicHttpsUrl("https://www.exemple.fr")).toBe(true);
    expect(isPublicHttpsUrl("http://www.exemple.fr")).toBe(false);
    expect(isPublicHttpsUrl("https://localhost:3000")).toBe(false);
    expect(isPublicHttpsUrl("pas une url")).toBe(false);
  });
});
