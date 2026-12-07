/**
 * scan-round3-fixes.mjs — Combined scan for round 3 post-deployment fixes.
 *
 * Reports:
 * 1. decyzjaPobytowaDo from wrong source (no matching karta in attachments)
 * 2. Stanowiska w formie zależnej (dopełniacz zamiast mianownika)
 * 3. Imiona z przedrostkami (El, Mc, etc.) w złym zapisie
 * 4. Duplikaty załączników (SHA-256 hash) — existing files
 * 5. Umowy współpracy w TRC (do przeniesienia do "Współpraca")
 *
 * Usage:
 *   node scripts/scan-round3-fixes.mjs                        → dry-run report
 *   node scripts/scan-round3-fixes.mjs --clear-wrong-karta    → clear wrong decyzjaPobytowaDo
 *   node scripts/scan-round3-fixes.mjs --fix-wspolpraca       → move cooperation to wspolpraca folder
 *   node scripts/scan-round3-fixes.mjs --compute-hashes       → compute SHA-256 for all attachments
 */
import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "crypto";

const prisma = new PrismaClient();
const CLEAR_KARTA = process.argv.includes("--clear-wrong-karta");
const FIX_WSPOLPRACA = process.argv.includes("--fix-wspolpraca");
const FIX_STANOWISKA = process.argv.includes("--fix-stanowiska");
const COMPUTE_HASHES = process.argv.includes("--compute-hashes");

// --- 1. decyzjaPobytowaDo from wrong source ---
async function scanWrongKartaDates() {
  console.log("=== 1. decyzjaPobytowaDo from wrong sources ===");
  const foreigners = await prisma.fdkForeigner.findMany({
    where: { decyzjaPobytowaDo: { not: null } },
    select: { id: true, imie: true, nazwisko: true, decyzjaPobytowaDo: true, hidden: true },
    orderBy: { nazwisko: "asc" },
  });

  // For each foreigner with decyzjaPobytowaDo, check if the date matches any residence basis dataDo
  let wrongCount = 0;
  for (const f of foreigners) {
    const resBases = await prisma.fdkResidenceBasis.findMany({
      where: { foreignerId: f.id, typ: { notIn: ["POBYT_NA_PRZEDLUZENIU", "WIZA", "RUCH_BEZWIZOWY"] }, status: { not: "BLEDNY_ODCZYT" } },
      select: { dataDo: true, typ: true, nrDecyzji: true },
    });
    const kpDate = f.decyzjaPobytowaDo?.toISOString?.()?.slice(0, 10) ?? String(f.decyzjaPobytowaDo).slice(0, 10);
    const matchesResidence = resBases.some(rb => {
      const rbDate = rb.dataDo?.toISOString?.()?.slice(0, 10) ?? String(rb.dataDo).slice(0, 10);
      return rbDate === kpDate;
    });
    if (!matchesResidence && resBases.length > 0) {
      wrongCount++;
      console.log(`  #${f.id} ${f.imie ?? ""} ${f.nazwisko}${f.hidden ? " (UKRYTY)" : ""}: decyzjaPobytowaDo = ${kpDate}, NO matching residence basis`);
      if (CLEAR_KARTA) {
        await prisma.fdkForeigner.update({ where: { id: f.id }, data: { decyzjaPobytowaDo: null } });
        await prisma.fdkChangeLog.create({
          data: { foreignerId: f.id, changedBy: "scan-round3-fixes", field: "decyzjaPobytowaDo", oldValue: kpDate, newValue: "null (cleared — date from wrong source)" },
        });
      }
    }
  }
  console.log(`  Total with wrong dates: ${wrongCount}/${foreigners.length}`);
}

// --- 2. Stanowiska w formie zależnej ---
async function scanStanowiska() {
  console.log("\n=== 2. Stanowiska w formie zależnej ===");
  const DEPENDENT_ENDINGS = [
    { ending: /^twórcy\b/i, nominative: "twórca" },
    { ending: /^specjalisty\b/i, nominative: "specjalista" },
    { ending: /^programisty\b/i, nominative: "programista" },
    { ending: /^nauczyciela\b/i, nominative: "nauczyciel" },
    { ending: /^lektora\b/i, nominative: "lektor" },
    { ending: /^tłumacza\b/i, nominative: "tłumacz" },
    { ending: /^kucharza\b/i, nominative: "kucharz" },
    { ending: /^kierowcy\b/i, nominative: "kierowca" },
    { ending: /^pracownika\b/i, nominative: "pracownik" },
    { ending: /^asystenta\b/i, nominative: "asystent" },
    { ending: /^konsultanta\b/i, nominative: "konsultant" },
  ];

  const bases = await prisma.fdkEmploymentBase.findMany({
    where: { stanowisko: { not: null } },
    select: { id: true, foreignerId: true, stanowisko: true },
  });

  let count = 0;
  for (const b of bases) {
    if (!b.stanowisko) continue;
    const word = b.stanowisko.trim();
    for (const rule of DEPENDENT_ENDINGS) {
      if (rule.ending.test(word)) {
        const proposed = word.replace(rule.ending, rule.nominative);
        console.log(`  base #${b.id} (foreigner #${b.foreignerId}): "${word}" → "${proposed}"`);
        if (FIX_STANOWISKA) {
          await prisma.fdkEmploymentBase.update({ where: { id: b.id }, data: { stanowisko: proposed } });
          await prisma.fdkChangeLog.create({
            data: { foreignerId: b.foreignerId, changedBy: "scan-round3-fixes", field: "stanowisko", oldValue: word, newValue: proposed },
          });
        }
        count++;
        break;
      }
    }
  }
  console.log(`  Total dependent-form stanowiska: ${count}/${bases.length}`);
}

// --- 3. Name prefixes ---
async function scanNamePrefixes() {
  console.log("\n=== 3. Name prefixes (El, Mc, etc.) ===");
  const PREFIXES = /^(el|al|mc|mac|o'|de|van|von|da|di|la|le|ben|bin|abu)\b/i;

  const foreigners = await prisma.fdkForeigner.findMany({
    select: { id: true, imie: true, nazwisko: true, hidden: true },
  });

  let count = 0;
  for (const f of foreigners) {
    const issues = [];
    if (f.imie && PREFIXES.test(f.imie) && f.imie[0] === f.imie[0].toLowerCase()) {
      issues.push(`imie: "${f.imie}" — lowercase prefix`);
    }
    if (f.nazwisko && PREFIXES.test(f.nazwisko) && f.nazwisko[0] === f.nazwisko[0].toLowerCase()) {
      issues.push(`nazwisko: "${f.nazwisko}" — lowercase prefix`);
    }
    // Check for swapped name/surname
    if (f.imie && f.nazwisko && f.imie.split(" ").length > 2 && f.nazwisko.split(" ").length <= 1) {
      issues.push(`possible swap: imie="${f.imie}", nazwisko="${f.nazwisko}"`);
    }
    if (issues.length > 0) {
      count++;
      console.log(`  #${f.id}${f.hidden ? " (UKRYTY)" : ""}: ${issues.join("; ")}`);
    }
  }
  console.log(`  Total with prefix issues: ${count}`);
}

// --- 5. Cooperation agreements in TRC folder ---
async function scanWspolpraca() {
  console.log("\n=== 5. Cooperation agreements in wrong folder ===");
  const WSPOLPRACA_PATTERNS = [/umowa\s*wsp[oó][łl]prac/i, /umowa[\s_-]*wspolprac/i, /cooperation\s*agreement/i, /aneks.*wsp[oó][łl]prac/i, /\brodo\b/i, /zako[nń]czenie\s*wsp[oó][łl]prac/i];
  // Exclude: documents that match but are NOT cooperation agreements
  const EXCLUDE_PATTERNS = [/decyzja/i, /ochrona\s*(mi[eę]dzynarodow|uzupe[łl]niaj)/i, /paszport/i, /karta\s*pobytu/i, /zezwolenie/i, /o[sś]wiadczenie(?!\s*rodo)/i];

  const attachments = await prisma.fdkAttachment.findMany({
    where: { folder: { not: "wspolpraca" } },
    select: { id: true, foreignerId: true, nazwaWyswietlana: true, nazwaPliku: true, folder: true },
  });

  let count = 0;
  const skipped = [];
  for (const a of attachments) {
    const name = a.nazwaWyswietlana + " " + a.nazwaPliku;
    if (WSPOLPRACA_PATTERNS.some(p => p.test(name))) {
      // Check exclusions — don't move decyzje, paszporty etc.
      if (EXCLUDE_PATTERNS.some(p => p.test(name))) {
        skipped.push(a);
        continue;
      }
      count++;
      console.log(`  #${a.id} (foreigner #${a.foreignerId}): "${a.nazwaWyswietlana}" [${a.folder}] → wspolpraca`);
      if (FIX_WSPOLPRACA) {
        await prisma.fdkAttachment.update({ where: { id: a.id }, data: { folder: "wspolpraca" } });
      }
    }
  }
  if (skipped.length > 0) {
    console.log(`\n  Skipped (false positives): ${skipped.length}`);
    for (const a of skipped) {
      console.log(`    #${a.id}: "${a.nazwaWyswietlana}" [${a.folder}] — excluded`);
    }
  }
  console.log(`  Total to move: ${count}`);
}

async function main() {
  console.log(process.argv.some(a => a.startsWith("--")) ? "=== APPLYING ===" : "=== DRY RUN ===\n");

  await scanWrongKartaDates();
  await scanStanowiska();
  await scanNamePrefixes();
  await scanWspolpraca();

  if (COMPUTE_HASHES) {
    console.log("\n=== Computing SHA-256 hashes (this may take a while) ===");
    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
    const attachments = await prisma.fdkAttachment.findMany({
      where: { contentHash: null },
      select: { id: true, storagePath: true },
    });
    console.log(`  Attachments without hash: ${attachments.length}`);
    let done = 0;
    for (const a of attachments) {
      try {
        const { data, error } = await supabase.storage.from("fdk-attachments").download(a.storagePath);
        if (error || !data) { console.log(`  SKIP #${a.id}: ${error?.message}`); continue; }
        const buf = Buffer.from(await data.arrayBuffer());
        const hash = createHash("sha256").update(buf).digest("hex");
        await prisma.fdkAttachment.update({ where: { id: a.id }, data: { contentHash: hash } });
        done++;
        if (done % 50 === 0) console.log(`  ...${done}/${attachments.length}`);
      } catch (e) { console.log(`  ERROR #${a.id}: ${e.message}`); }
    }
    console.log(`  Computed: ${done}/${attachments.length}`);
  }

  console.log("\nDone.");
  await prisma.$disconnect();
}

main().catch(console.error);
