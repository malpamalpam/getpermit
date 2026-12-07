/**
 * normalize-companies.mjs — Scan all employment bases for firma variants, normalize to dictionary.
 *
 * Usage:
 *   node scripts/normalize-companies.mjs           → dry-run report (CSV)
 *   node scripts/normalize-companies.mjs --apply   → create companies + link bases
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const DRY_RUN = !process.argv.includes("--apply");

/** Normalize firma string for comparison. */
function normalizeFirma(s) {
  return s
    .toLowerCase()
    .replace(/\b(sp\.?\s*z\.?\s*o\.?o\.?|s\.?a\.?|s\.?c\.?|sp\.j\.?|spółka\s+z\s+o\.o\.|spółka\s+akcyjna)\b/gi, "")
    .replace(/\b(ul\.?|lok\.?|nr\.?|m\.?)\b/gi, "")
    .replace(/[^\wąćęłńóśźżĄĆĘŁŃÓŚŹŻ\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Extract NIP from firma string if present. */
function extractNip(s) {
  const match = s.match(/(?:NIP\s*)?(\d{10})/);
  return match ? match[1] : null;
}

async function main() {
  console.log(DRY_RUN ? "=== DRY RUN ===" : "=== APPLYING ===");

  // Fetch all distinct firma values
  const bases = await prisma.fdkEmploymentBase.findMany({
    where: { firma: { not: null } },
    select: { id: true, firma: true, companyId: true },
  });

  // Group by normalized firma
  const groups = new Map();
  for (const b of bases) {
    if (!b.firma) continue;
    const key = normalizeFirma(b.firma);
    if (!key) continue;
    const group = groups.get(key) || { variants: new Set(), baseIds: [], nips: new Set() };
    group.variants.add(b.firma);
    group.baseIds.push(b.id);
    const nip = extractNip(b.firma);
    if (nip) group.nips.add(nip);
    groups.set(key, group);
  }

  // Report
  console.log(`\n=== FIRMA VARIANTS REPORT ===`);
  console.log(`Total firma values: ${bases.length}`);
  console.log(`Distinct normalized groups: ${groups.size}`);
  console.log();

  const multiVariant = [];
  for (const [key, group] of groups) {
    if (group.variants.size > 1) {
      multiVariant.push({ key, ...group });
    }
  }

  if (multiVariant.length > 0) {
    console.log(`Groups with multiple variants (need normalization):`);
    for (const g of multiVariant) {
      console.log(`\n  Normalized: "${g.key}"`);
      console.log(`  NIP: ${[...g.nips].join(", ") || "brak"}`);
      console.log(`  Variants (${g.variants.size}):`);
      for (const v of g.variants) {
        console.log(`    - "${v}"`);
      }
      console.log(`  Bases: ${g.baseIds.length}`);
    }
  } else {
    console.log("No duplicate variants found.");
  }

  // Create companies and link
  if (!DRY_RUN) {
    console.log("\n=== Creating companies ===");
    for (const [key, group] of groups) {
      // Pick the most detailed variant as canonical name
      const variants = [...group.variants];
      const canonical = variants.reduce((best, v) => v.length > best.length ? v : best, variants[0]);
      const nip = [...group.nips][0] || null;

      // Check if already exists
      let company = await prisma.fdkCompany.findUnique({ where: { nazwa: canonical } });
      if (!company) {
        company = await prisma.fdkCompany.create({
          data: {
            nazwa: canonical,
            nip,
            aliasy: variants.length > 1 ? variants : [],
          },
        });
        console.log(`  Created: "${canonical}" (ID: ${company.id}, aliasy: ${variants.length > 1 ? variants.length : 0})`);
      }

      // Link bases
      const updated = await prisma.fdkEmploymentBase.updateMany({
        where: { id: { in: group.baseIds }, companyId: null },
        data: { companyId: company.id },
      });
      if (updated.count > 0) {
        console.log(`  Linked ${updated.count} bases to company #${company.id}`);
      }
    }
  }

  console.log("\nDone.", DRY_RUN ? "Run with --apply to execute." : "Applied.");
  await prisma.$disconnect();
}

main().catch(console.error);
