import { notFound } from "next/navigation";
import { followRedirect } from "@/lib/redirects";

/**
 * Anciennes adresses de la boutique IONOS (/boutique/NOM-p123456, /boutique/NOM-c123456) :
 * redirection permanente vers la fiche produit ou la catégorie correspondante.
 */
export default async function AncienneAdresse({ params }: { params: Promise<{ ancien: string }> }) {
  const { ancien } = await params;
  await followRedirect(`/boutique/${decodeURIComponent(ancien)}`);
  notFound();
}
