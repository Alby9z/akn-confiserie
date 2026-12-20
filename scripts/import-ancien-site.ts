/**
 * Importe les produits de l'ancien site (boutique IONOS / Ecwid, aknconfiserie90.fr).
 * Données récupérées le 20/12/2026 dans prisma/ancien-site/ (produits.json + images/).
 *
 *   npm run import:ancien-site            → crée les catégories et produits manquants
 *   npm run import:ancien-site -- --maj   → met aussi à jour les produits déjà importés
 *                                            (textes, prix, catégorie ; jamais le stock)
 *
 * Ré-exécutable sans risque : sans --maj, un produit déjà présent (même slug) n'est pas modifié.
 * Les anciennes adresses (/boutique/NOM-p123456) sont redirigées vers les nouvelles fiches.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { put } from "@vercel/blob";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

if (existsSync(".env")) process.loadEnvFile(".env");

type OldProduct = {
  ecwidId: number;
  ancienNom: string;
  ancienneUrl: string;
  categorie: string | null;
  name: string;
  slug: string;
  priceCents: number;
  compareAtPriceCents: number | null;
  packaging: string | null;
  netWeightGrams: number | null;
  stock: number;
  sku: string | null;
  description: string;
  ingredients: string | null;
  allergens: string | null;
  allergenesNonRenseignes: boolean;
  mayContain: string | null;
  nutrition: string | null;
  storageInfo: string | null;
  images: { file: string; alt: string }[];
};

const DATA_DIR = join(__dirname, "..", "prisma", "ancien-site");
const STORAGE_DIR = resolve(process.env.STORAGE_DIR || "./storage");
/** Sur Vercel, les photos vont dans le store Vercel Blob privé (comme src/lib/storage.ts). */
const USE_BLOB = Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);
const MIME: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

async function storeImage(file: string) {
  const key = `products/${file}`;
  const source = join(DATA_DIR, "images", file);
  if (USE_BLOB) {
    const contentType = MIME[file.split(".").pop() ?? ""] ?? "application/octet-stream";
    await put(key, readFileSync(source), { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType });
  } else {
    const target = join(STORAGE_DIR, key);
    if (!existsSync(target)) copyFileSync(source, target);
  }
  return key;
}

/** Catégories de l'ancien site, avec leur ancien identifiant Ecwid (pour les redirections). */
const CATEGORIES = [
  { name: "Bonbons lisses", slug: "bonbons-lisses", oldPath: "/boutique/Bonbons-lisse-c207667300" },
  { name: "Bonbons acidulés", slug: "bonbons-acidules", oldPath: "/boutique/Bonbons-acidule-c207668568" },
  { name: "Boissons", slug: "boissons", oldPath: "/boutique/Boisson-c210119251" },
];

async function main() {
  const update = process.argv.includes("--maj");
  const products: OldProduct[] = JSON.parse(readFileSync(join(DATA_DIR, "produits.json"), "utf8"));
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

  try {
    const categoryIds = new Map<string, string>();
    for (const [i, c] of CATEGORIES.entries()) {
      const cat = await db.category.upsert({
        where: { slug: c.slug },
        // Une catégorie proposée masquée (ex. « Bonbons acidulés ») devient visible : elle contient des produits.
        update: { isActive: true },
        create: { name: c.name, slug: c.slug, position: i, isActive: true },
      });
      categoryIds.set(c.name, cat.id);
      await db.urlRedirect.upsert({ where: { fromPath: c.oldPath }, create: { fromPath: c.oldPath, toPath: `/categorie/${cat.slug}` }, update: {} });
    }

    if (!USE_BLOB) mkdirSync(join(STORAGE_DIR, "products"), { recursive: true });
    let created = 0, updated = 0, skipped = 0, images = 0;

    for (const p of products) {
      const data = {
        name: p.name,
        description: p.description,
        priceCents: p.priceCents,
        compareAtPriceCents: p.compareAtPriceCents,
        packaging: p.packaging,
        netWeightGrams: p.netWeightGrams,
        ingredients: p.ingredients,
        allergens: p.allergens,
        mayContain: p.mayContain,
        nutrition: p.nutrition,
        storageInfo: p.storageInfo,
        categoryId: p.categorie ? (categoryIds.get(p.categorie) ?? null) : null,
      };

      const existing = await db.product.findUnique({ where: { slug: p.slug }, include: { images: true } });
      let productId: string;
      if (!existing) {
        const created_ = await db.product.create({ data: { ...data, slug: p.slug, stock: p.stock, isActive: true } });
        productId = created_.id;
        created++;
      } else {
        productId = existing.id;
        if (update) {
          await db.product.update({ where: { id: existing.id }, data });
          updated++;
        } else skipped++;
      }

      // Photos : copiées dans le stockage, ajoutées seulement si le produit n'en a encore aucune.
      const hasImages = existing ? existing.images.length > 0 : false;
      if (!hasImages) {
        for (const [position, img] of p.images.entries()) {
          const key = await storeImage(img.file);
          await db.productImage.create({ data: { productId, storageKey: key, alt: img.alt, position } });
          images++;
        }
      }

      await db.urlRedirect.upsert({ where: { fromPath: p.ancienneUrl }, create: { fromPath: p.ancienneUrl, toPath: `/produit/${p.slug}` }, update: {} });
    }

    await db.auditLog.create({
      data: { action: "catalog.import_ancien_site", entityType: "Product", entityId: "ancien-site", metadata: { via: "cli", created, updated, skipped, images } },
    });

    console.log(`Import terminé : ${created} produit(s) créé(s), ${updated} mis à jour, ${skipped} déjà présent(s), ${images} photo(s) ajoutée(s).`);
    const noAllergens = products.filter((p) => p.allergenesNonRenseignes).length;
    if (noAllergens) console.log(`À vérifier : ${noAllergens} produit(s) sans allergènes renseignés sur l'ancien site (voir l'administration).`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
