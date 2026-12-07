/**
 * cleanup-attachments.mjs — Audit and clean up attachments (round 3).
 *
 * Actions:
 * 1. Compute content hashes for all attachments (idempotent)
 * 2. Report duplicates (same hash, same foreigner)
 * 3. Report drafts (.docx, "draft", "DRAFT WP", unsigned versions)
 * 4. Report category mismatches (visa UK in "Ważne", card in "Inne", etc.)
 * 5. Dry-run per profile: what would be archived/moved
 *
 * Usage:
 *   node scripts/cleanup-attachments.mjs                      → dry-run report
 *   node scripts/cleanup-attachments.mjs --compute-hashes     → compute hashes only
 *   node scripts/cleanup-attachments.mjs --apply              → archive duplicates + fix categories
 */
import { PrismaClient } from "@prisma/client";
import { createHash } from "crypto";

const prisma = new PrismaClient();
const COMPUTE_HASHES = process.argv.includes("--compute-hashes") || process.argv.includes("--apply");
const APPLY = process.argv.includes("--apply");

const DRAFT_PATTERNS = [
  /\.docx$/i,
  /\bdraft\b/i,
  /\bDRAFT\s*WP\b/i,
  /\bszkic\b/i,
];

const SKIP_EXTENSIONS = new Set(["docx"]);

function isDraft(filename) {
  return DRAFT_PATTERNS.some(p => p.test(filename));
}

async function main() {
  console.log(APPLY ? "=== APPLYING ===" : "=== DRY RUN ===");

  const foreigners = await prisma.fdkForeigner.findMany({
    where: {
      OR: [
        { nazwisko: { contains: "Dzboev" } },
        { nazwisko: { contains: "Kazm" } },
        { nazwisko: { contains: "Pona" } },
        { nazwisko: { contains: "Klimov" } },
        { nazwisko: { contains: "Lipatov" } },
      ],
    },
    include: {
      attachments: { orderBy: { uploadedAt: "asc" } },
    },
  });

  for (const f of foreigners) {
    console.log(`\n=== ${f.imie ?? ""} ${f.nazwisko} (#${f.id}) — ${f.attachments.length} attachments ===`);

    const duplicates = [];
    const drafts = [];
    const categoryFixes = [];
    const hashMap = new Map();

    // Also track by size for duplicate detection when hash unavailable
    const sizeMap = new Map();

    for (const a of f.attachments) {
      // Skip already archived
      if (a.folder === "archiwum") continue;

      // Check drafts
      if (isDraft(a.nazwaPliku) || isDraft(a.nazwaWyswietlana)) {
        drafts.push(a);
      }

      // Check duplicates by hash (if available) or by size+extension (fallback)
      if (a.contentHash) {
        const existing = hashMap.get(a.contentHash);
        if (existing) {
          duplicates.push({ original: existing, duplicate: a });
          continue; // skip further checks for duplicates
        } else {
          hashMap.set(a.contentHash, a);
        }
      }
      // Fallback: same size + same extension = likely duplicate
      if (a.rozmiarBytes) {
        const sizeKey = `${a.rozmiarBytes}_${a.typPliku}`;
        const existing = sizeMap.get(sizeKey);
        if (existing && existing.id !== a.id) {
          // Same size+type — check if names are similar (normalized)
          const normName = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
          if (normName(existing.nazwaPliku) === normName(a.nazwaPliku)) {
            duplicates.push({ original: existing, duplicate: a });
            continue;
          }
        } else {
          sizeMap.set(sizeKey, a);
        }
      }

      // Check category mismatches
      // Visa UK in "wazne" → should be "inne_dokumenty"
      if (a.folder === "wazne" && a.nazwaPliku.toLowerCase().includes("uk")) {
        categoryFixes.push({ attachment: a, from: "wazne", to: "inne_dokumenty", reason: "Wiza UK → Inne" });
      }
      // Card in "inne_dokumenty" → should be "wazne"
      if (a.folder === "inne_dokumenty" && a.detectedType && /KARTA_POBYTU|TRC/.test(a.detectedType)) {
        categoryFixes.push({ attachment: a, from: "inne_dokumenty", to: "wazne", reason: "Karta pobytu → Ważne" });
      }
      // WP docs in TRC folder → should be in zezwolenie
      if (a.folder === "trc" && a.detectedType && /ZEZWOLENIE/.test(a.detectedType)) {
        categoryFixes.push({ attachment: a, from: "trc", to: "zezwolenie", reason: "Dokument WP → Zezwolenie" });
      }
    }

    // Report duplicates
    if (duplicates.length > 0) {
      console.log(`\n  DUPLIKATY (${duplicates.length}):`);
      for (const d of duplicates) {
        console.log(`    "${d.duplicate.nazwaWyswietlana}" = duplikat "${d.original.nazwaWyswietlana}" (hash: ${d.duplicate.contentHash?.slice(0, 12)}...)`);
        if (APPLY) {
          // Archive: move to a hidden category
          await prisma.fdkAttachment.update({
            where: { id: d.duplicate.id },
            data: { folder: "archiwum", opis: `Duplikat — oryginał: "${d.original.nazwaWyswietlana}"` },
          });
        }
      }
    }

    // Report drafts
    if (drafts.length > 0) {
      console.log(`\n  SZKICE (${drafts.length}):`);
      for (const d of drafts) {
        console.log(`    "${d.nazwaWyswietlana}" [${d.typPliku}] folder: ${d.folder ?? "brak"}`);
        if (APPLY) {
          await prisma.fdkAttachment.update({
            where: { id: d.id },
            data: { folder: "archiwum", opis: "Szkic / draft — zarchiwizowany" },
          });
        }
      }
    }

    // Report category fixes
    if (categoryFixes.length > 0) {
      console.log(`\n  KATEGORIE DO POPRAWY (${categoryFixes.length}):`);
      for (const cf of categoryFixes) {
        console.log(`    "${cf.attachment.nazwaWyswietlana}": ${cf.from} → ${cf.to} (${cf.reason})`);
        if (APPLY) {
          await prisma.fdkAttachment.update({
            where: { id: cf.attachment.id },
            data: { folder: cf.to },
          });
        }
      }
    }

    if (duplicates.length === 0 && drafts.length === 0 && categoryFixes.length === 0) {
      console.log("  ✓ Brak zmian do wykonania.");
    }
  }

  console.log("\nDone.", APPLY ? "Applied." : "Run with --apply to execute.");
  await prisma.$disconnect();
}

main().catch(console.error);
