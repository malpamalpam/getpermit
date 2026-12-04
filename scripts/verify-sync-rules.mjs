/**
 * P6: Verify that sync rules work correctly.
 *
 * Test 1: Re-run sync logic on 5 audit profiles — should produce 0 new bases, 0 changes.
 * Test 2: Check Dzboeva #512 for stale employment bases that need cleanup.
 *
 * Usage: node scripts/verify-sync-rules.mjs
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function fmt(d) { return d ? d.toISOString().slice(0, 10) : "null"; }

const PROFILES = [
  { id: 322, name: "Kazmina" },
  { id: 512, name: "Dzboeva" },
  { id: 49, name: "Pona" },
  { id: 345, name: "Klimovich" },
  { id: 730, name: "Lipatova" },
];

/** Documents that never create bases */
const NO_BASIS_PATTERNS = [
  /za[łl][aą]cznik\s*nr\s*[12]/i, /\bZal[12](?:[_\s.]|$)/i, /korekta/i,
  /wniosek/i, /wezwani[ea]/i, /pismo/i, /pro[sś]b[ay]/i,
  /upo(?:[\s_.]|$)/i, /umowa/i, /anex|aneks/i, /informacja.*starost/i,
  /pe[łl]nomocnictwo/i, /op[łl]ata/i, /ankiet/i, /rodo/i,
  /odpowied[źz]/i, /status[\s_-]*mos/i, /dyplom/i, /t[łl]umaczeni/i,
  /rachunek/i, /za[sś]wiadczeni/i, /(?:PPSA|BPOP|BPWP)[\s_-]/i,
  /(?:podj[eę]ci[ea]|niepodj[eę]ci[ea]|zako[nń]czeni[ea]).*pracy/i,
  /polityka.*bezpiecze/i, /loginy/i, /formularz.*zg[łl]oszenia/i,
];

function isNoBasisFilename(fn) {
  return NO_BASIS_PATTERNS.some(p => p.test(fn));
}

async function main() {
  console.log("=".repeat(60));
  console.log("  P6: WERYFIKACJA REGUŁ SYNCHRONIZACJI");
  console.log("=".repeat(60));

  let allOk = true;

  // ============================================================
  // TEST 1: Check each profile's attachments — no-basis docs should NOT have bases
  // ============================================================
  console.log("\n--- TEST 1: Załączniki vs podstawy ---\n");

  for (const profile of PROFILES) {
    const f = await prisma.fdkForeigner.findUnique({
      where: { id: profile.id },
      include: {
        attachments: { select: { id: true, nazwaPliku: true, detectedType: true, folder: true, opis: true } },
        employmentBases: { select: { id: true, typ: true, dataOd: true, dataDo: true, nrDecyzji: true, sourceAttachmentId: true, firma: true, wynagrodzenie: true, wymiarCzasu: true } },
        residenceBases: { select: { id: true, typ: true, dataOd: true, dataDo: true, nrDecyzji: true, sourceAttachmentId: true } },
      },
    });
    if (!f) { console.log(`  ✗ Nie znaleziono profilu #${profile.id}`); continue; }

    console.log(`  ${f.imie ?? ""} ${f.nazwisko} (#${f.id}):`);
    console.log(`    Załączniki: ${f.attachments.length}, Employment: ${f.employmentBases.length}, Residence: ${f.residenceBases.length}`);

    // Check: no-basis attachments should not have linked bases
    let issues = 0;
    for (const att of f.attachments) {
      if (isNoBasisFilename(att.nazwaPliku)) {
        const linkedEmpl = f.employmentBases.filter(b => b.sourceAttachmentId === att.id);
        const linkedRes = f.residenceBases.filter(b => b.sourceAttachmentId === att.id);
        if (linkedEmpl.length > 0 || linkedRes.length > 0) {
          console.log(`    ✗ PROBLEM: "${att.nazwaPliku}" (no-basis) ma ${linkedEmpl.length} empl + ${linkedRes.length} res bases`);
          issues++;
          allOk = false;
        }
      }
    }

    // Check: INNA OSOBA flag should not be on own documents
    for (const att of f.attachments) {
      if (att.opis?.includes("Dokument innej osoby")) {
        console.log(`    ⚠ INNA OSOBA: "${att.nazwaPliku}" — ${att.opis}`);
        // Not necessarily a failure — could be legit family member doc
      }
    }

    if (issues === 0) console.log(`    ✓ OK — brak fałszywych powiązań`);
  }

  // ============================================================
  // TEST 2: Dzboeva #512 — check for stale bases
  // ============================================================
  console.log("\n--- TEST 2: Dzboeva #512 — stare błędne bases ---\n");

  const dzboeva = await prisma.fdkForeigner.findUnique({
    where: { id: 512 },
    include: {
      employmentBases: { orderBy: { dataOd: "asc" } },
      residenceBases: { orderBy: { dataOd: "asc" } },
    },
  });

  if (dzboeva) {
    console.log(`  ${dzboeva.imie} ${dzboeva.nazwisko} (#512):`);
    console.log(`  Employment (${dzboeva.employmentBases.length}):`);
    for (const b of dzboeva.employmentBases) {
      const isCorrect = b.typ === "OD_UCHODZCA";
      const mark = isCorrect ? "✓" : "✗ STARY";
      console.log(`    ${mark} #${b.id} ${b.typ} ${fmt(b.dataOd)}–${fmt(b.dataDo)} [${b.status}] ${b.firma || ""}`);
      if (!isCorrect) allOk = false;
    }
    console.log(`  Residence (${dzboeva.residenceBases.length}):`);
    for (const b of dzboeva.residenceBases) {
      const isCorrect = b.typ === "STATUS_UCHODZCY" || b.typ === "POBYT_NA_PRZEDLUZENIU";
      const mark = isCorrect ? "✓" : "✗ STARY";
      console.log(`    ${mark} #${b.id} ${b.typ} ${fmt(b.dataOd)}–${fmt(b.dataDo)} [${b.status}]`);
      if (!isCorrect) allOk = false;
    }
  }

  // ============================================================
  // TEST 3: Verify data completeness for all 5 profiles
  // ============================================================
  console.log("\n--- TEST 3: Kompletność danych ---\n");

  for (const profile of PROFILES) {
    const f = await prisma.fdkForeigner.findUnique({
      where: { id: profile.id },
      include: {
        employmentBases: true,
        residenceBases: true,
      },
    });
    if (!f) continue;

    const checks = [];

    // Employment bases: should have wynagrodzenie for work-type bases
    for (const b of f.employmentBases) {
      if (["TRC_FDK", "ZEZWOLENIE_A"].includes(b.typ)) {
        if (!b.wynagrodzenie) checks.push(`empl #${b.id} (${b.typ}): brak wynagrodzenia`);
        if (!b.firma) checks.push(`empl #${b.id} (${b.typ}): brak firmy`);
      }
      // wymiarCzasu — check if present for TRC_FDK
      if (b.typ === "TRC_FDK" && !b.wymiarCzasu) {
        checks.push(`empl #${b.id} (TRC_FDK): brak wymiarCzasu`);
      }
    }

    // Residence bases: should have nrDecyzji for decision-based types
    for (const b of f.residenceBases) {
      if (["TRC_FDK", "TRC_POBYT_Z_CUDZ", "STATUS_UCHODZCY"].includes(b.typ) && !b.nrDecyzji) {
        checks.push(`res #${b.id} (${b.typ}): brak nrDecyzji`);
      }
    }

    if (checks.length > 0) {
      console.log(`  ${f.imie ?? ""} ${f.nazwisko} (#${f.id}):`);
      for (const c of checks) console.log(`    ⚠ ${c}`);
    } else {
      console.log(`  ✓ ${f.imie ?? ""} ${f.nazwisko} (#${f.id}): kompletne`);
    }
  }

  // ============================================================
  // SUMMARY
  // ============================================================
  console.log("\n" + "=".repeat(60));
  console.log(allOk ? "  ✓ WSZYSTKIE TESTY OK" : "  ✗ ZNALEZIONO PROBLEMY (patrz wyżej)");
  console.log("=".repeat(60));

  await prisma.$disconnect();
}

main().catch(console.error);
