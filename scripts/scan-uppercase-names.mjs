/**
 * scan-uppercase-names.mjs — Scan all foreigners for names in ALL CAPS and fix to title case.
 *
 * Usage:
 *   node scripts/scan-uppercase-names.mjs            → dry-run report
 *   node scripts/scan-uppercase-names.mjs --apply    → fix names
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const DRY_RUN = !process.argv.includes("--apply");

/** Convert ALL CAPS name to Title Case. Handles multi-word names, hyphens. */
function toTitleCase(s) {
  if (!s) return s;
  return s.replace(/\b\w+/g, word => {
    if (word.length <= 2) return word.toLowerCase(); // "de", "di", etc.
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  });
}

function isAllCaps(s) {
  if (!s) return false;
  // At least 2 alpha chars, all uppercase
  const alpha = s.replace(/[^a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, "");
  return alpha.length >= 2 && alpha === alpha.toUpperCase();
}

async function main() {
  console.log(DRY_RUN ? "=== DRY RUN ===" : "=== APPLYING ===");

  const foreigners = await prisma.fdkForeigner.findMany({
    select: { id: true, imie: true, nazwisko: true },
  });

  const toFix = [];
  for (const f of foreigners) {
    const fixes = {};
    if (isAllCaps(f.imie)) fixes.imie = toTitleCase(f.imie);
    if (isAllCaps(f.nazwisko)) fixes.nazwisko = toTitleCase(f.nazwisko);
    if (Object.keys(fixes).length > 0) {
      toFix.push({ id: f.id, old: { imie: f.imie, nazwisko: f.nazwisko }, fixes });
    }
  }

  console.log(`\n=== UPPERCASE NAMES REPORT ===`);
  console.log(`Total foreigners: ${foreigners.length}`);
  console.log(`Names in ALL CAPS: ${toFix.length}`);

  for (const f of toFix) {
    const changes = Object.entries(f.fixes).map(([k, v]) => `${k}: "${f.old[k]}" → "${v}"`).join(", ");
    console.log(`  #${f.id}: ${changes}`);
  }

  if (!DRY_RUN && toFix.length > 0) {
    console.log("\n=== Applying fixes ===");
    for (const f of toFix) {
      await prisma.fdkForeigner.update({ where: { id: f.id }, data: f.fixes });
      await prisma.fdkChangeLog.create({
        data: {
          foreignerId: f.id,
          changedBy: "scan-uppercase-names",
          field: "name_titlecase",
          oldValue: JSON.stringify(f.old),
          newValue: JSON.stringify(f.fixes),
        },
      });
    }
  }

  console.log("\nDone.", DRY_RUN ? "Run with --apply to execute." : "Applied.");
  await prisma.$disconnect();
}

main().catch(console.error);
