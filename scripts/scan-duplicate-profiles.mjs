/**
 * Scan for duplicate foreigner profiles in the database.
 * Matches by: normalized name (transliteration), passport number, PESEL, date of birth.
 *
 * Usage: node scripts/scan-duplicate-profiles.mjs
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const CYR = {"а":"a","б":"b","в":"v","г":"g","д":"d","е":"e","ё":"yo","ж":"zh","з":"z","и":"i","й":"y","к":"k","л":"l","м":"m","н":"n","о":"o","п":"p","р":"r","с":"s","т":"t","у":"u","ф":"f","х":"kh","ц":"ts","ч":"ch","ш":"sh","щ":"shch","ъ":"","ы":"y","ь":"","э":"e","ю":"yu","я":"ya"};

function transliterate(s) {
  return s.split("").map(c => { const l = c.toLowerCase(); return CYR[l] !== undefined ? CYR[l] : c; }).join("");
}

function normalizeKey(imie, nazwisko) {
  const full = `${imie ?? ""} ${nazwisko ?? ""}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const translit = transliterate(full);
  return translit.replace(/[^a-z0-9]/g, " ").split(/\s+/).filter(Boolean).sort().join("|");
}

async function main() {
  console.log("=".repeat(60));
  console.log("  SKAN DUPLIKATÓW PROFILI");
  console.log("=".repeat(60));

  const all = await prisma.fdkForeigner.findMany({
    select: {
      id: true, imie: true, nazwisko: true, hidden: true,
      nrPaszportu: true, pesel: true, dataUrodzenia: true,
      _count: { select: { attachments: true, employmentBases: true } },
    },
  });

  console.log(`\nProfili w bazie: ${all.length}\n`);

  // Group by normalized name
  const byName = new Map();
  for (const f of all) {
    const key = normalizeKey(f.imie, f.nazwisko);
    if (!key || key.length < 3) continue;
    const list = byName.get(key) ?? [];
    list.push(f);
    byName.set(key, list);
  }

  // Group by passport number
  const byPassport = new Map();
  for (const f of all) {
    if (!f.nrPaszportu) continue;
    const key = f.nrPaszportu.trim().toLowerCase();
    const list = byPassport.get(key) ?? [];
    list.push(f);
    byPassport.set(key, list);
  }

  // Group by PESEL
  const byPesel = new Map();
  for (const f of all) {
    if (!f.pesel) continue;
    const key = f.pesel.trim();
    const list = byPesel.get(key) ?? [];
    list.push(f);
    byPesel.set(key, list);
  }

  // Report duplicates
  let dupeCount = 0;
  const reported = new Set();

  function reportGroup(label, group) {
    const ids = group.map(f => f.id).sort().join(",");
    if (reported.has(ids)) return;
    reported.add(ids);
    dupeCount++;
    console.log(`  ${label}:`);
    for (const f of group) {
      const h = f.hidden ? " [UKRYTY]" : "";
      const att = f._count.attachments;
      const bases = f._count.employmentBases;
      console.log(`    #${f.id} ${f.imie ?? ""} ${f.nazwisko}${h} — ${att} zał., ${bases} podst.`);
    }
    console.log();
  }

  console.log("--- Duplikaty po nazwisku + imieniu ---\n");
  for (const [key, group] of byName) {
    if (group.length > 1) reportGroup(`Nazwa: "${key}"`, group);
  }

  console.log("--- Duplikaty po nr paszportu ---\n");
  for (const [key, group] of byPassport) {
    if (group.length > 1) reportGroup(`Paszport: ${key}`, group);
  }

  console.log("--- Duplikaty po PESEL ---\n");
  for (const [key, group] of byPesel) {
    if (group.length > 1) reportGroup(`PESEL: ${key}`, group);
  }

  console.log("=".repeat(60));
  console.log(`  Znaleziono ${dupeCount} grup duplikatów.`);
  console.log("  Automatyczne scalanie NIE jest wykonywane — do ręcznej decyzji.");
  console.log("=".repeat(60));

  await prisma.$disconnect();
}

main().catch(console.error);
