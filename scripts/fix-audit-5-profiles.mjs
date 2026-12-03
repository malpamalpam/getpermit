/**
 * Fix 5 profiles from the 02.12.2026 audit by Solomiia Shevchuk.
 *
 * Profiles: Kazmina, Dzboeva, Pona, Klimovich, Lipatova
 *
 * For each profile:
 * 1. Show current state (employment bases, residence bases)
 * 2. Show diff: what should change
 * 3. With --apply: delete false bases, fix types, clean data
 *
 * Usage:
 *   node scripts/fix-audit-5-profiles.mjs              # dry run (diff only)
 *   node scripts/fix-audit-5-profiles.mjs --apply      # apply fixes
 */

import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const CHANGED_BY = "fix-audit-5-profiles";

// Swobodny dostęp types — no firma/wynagrodzenie
const SWOBODNY_DOSTEP = new Set([
  "OD_POBYT_STALY", "OD_REZYDENT_UE", "OD_UCHODZCA", "OD_OCHRONA_UZUP",
  "OD_UE", "OD_UK_WYSTAPIENIE", "OD_WIZA_HUMAN", "OD_MALZONEK_PL",
  "OD_CZLONEK_RODZINY", "OD_HUMANITARNE", "OD_BLUE_CARD", "OD_ABSOLWENT",
]);

// Types that are indefinite (no dataDo)
const INDEFINITE_TYPES = new Set([
  "POBYT_STALY", "REZYDENT_UE", "STATUS_UCHODZCY", "OCHRONA_UZUPELNIAJACA",
  "OBYWATEL_UE", "STATUS_ABSOLWENTA",
]);

// ============================================================================
// Helpers
// ============================================================================

async function findForeigner(nazwisko) {
  const results = await prisma.fdkForeigner.findMany({
    where: { nazwisko: { contains: nazwisko, mode: "insensitive" } },
    include: {
      employmentBases: { orderBy: { dataOd: "asc" } },
      residenceBases: { orderBy: { dataOd: "asc" } },
    },
  });
  if (results.length === 0) {
    console.log(`  ✗ Nie znaleziono profilu: ${nazwisko}`);
    return null;
  }
  if (results.length > 1) {
    console.log(`  ? Znaleziono ${results.length} profili dla: ${nazwisko}`);
    for (const r of results) console.log(`    id=${r.id} ${r.imie} ${r.nazwisko}`);
  }
  return results[0];
}

function fmt(d) {
  return d ? d.toISOString().slice(0, 10) : "null";
}

function showBases(label, bases) {
  console.log(`  ${label} (${bases.length}):`);
  for (const b of bases) {
    const typ = b.typ || "?";
    const od = fmt(b.dataOd);
    const doDt = fmt(b.dataDo);
    const nr = b.nrDecyzji || b.nrOswiadczenia || b.nrWizy || "";
    const status = b.status;
    const firma = b.firma || "";
    const wyn = b.wynagrodzenie || "";
    console.log(`    #${b.id} ${typ} ${od}–${doDt} [${status}] ${nr} ${firma} ${wyn}`);
  }
}

async function logChange(foreignerId, field, oldVal, newVal) {
  if (!APPLY) return;
  await prisma.fdkChangeLog.create({
    data: { foreignerId, changedBy: CHANGED_BY, field, oldValue: oldVal, newValue: newVal },
  });
}

async function deleteEmploymentBase(base, reason) {
  console.log(`    ${APPLY ? "USUWAM" : "→ USUNĘ"} employment #${base.id} (${base.typ}) — ${reason}`);
  if (APPLY) {
    await prisma.fdkEmploymentBase.delete({ where: { id: base.id } });
    await logChange(base.foreignerId, "employment_base_delete", `#${base.id} ${base.typ}`, reason);
  }
}

async function deleteResidenceBase(base, reason) {
  console.log(`    ${APPLY ? "USUWAM" : "→ USUNĘ"} residence #${base.id} (${base.typ}) — ${reason}`);
  if (APPLY) {
    await prisma.fdkResidenceBasis.delete({ where: { id: base.id } });
    await logChange(base.foreignerId, "residence_base_delete", `#${base.id} ${base.typ}`, reason);
  }
}

async function updateEmploymentBase(id, data, reason) {
  console.log(`    ${APPLY ? "AKTUALIZUJĘ" : "→ ZAKTUALIZUJĘ"} employment #${id}: ${JSON.stringify(data)} — ${reason}`);
  if (APPLY) {
    const old = await prisma.fdkEmploymentBase.findUnique({ where: { id } });
    await prisma.fdkEmploymentBase.update({ where: { id }, data });
    await logChange(old.foreignerId, "employment_base_update", `#${id} ${old.typ}`, reason);
  }
}

async function createEmploymentBase(data, reason) {
  console.log(`    ${APPLY ? "TWORZĘ" : "→ UTWORZĘ"} employment (${data.typ}) — ${reason}`);
  if (APPLY) {
    const base = await prisma.fdkEmploymentBase.create({ data });
    await logChange(data.foreignerId, "employment_base_create", null, `#${base.id} ${data.typ}: ${reason}`);
    return base;
  }
  return { id: "DRY" };
}

async function createResidenceBase(data, reason) {
  console.log(`    ${APPLY ? "TWORZĘ" : "→ UTWORZĘ"} residence (${data.typ}) — ${reason}`);
  if (APPLY) {
    const base = await prisma.fdkResidenceBasis.create({ data });
    await logChange(data.foreignerId, "residence_base_create", null, `#${base.id} ${data.typ}: ${reason}`);
    return base;
  }
  return { id: "DRY" };
}

async function updateForeigner(id, data, reason) {
  console.log(`    ${APPLY ? "AKTUALIZUJĘ" : "→ ZAKTUALIZUJĘ"} foreigner #${id}: ${JSON.stringify(data)} — ${reason}`);
  if (APPLY) {
    await prisma.fdkForeigner.update({ where: { id }, data });
    for (const [key, value] of Object.entries(data)) {
      await logChange(id, key, null, value instanceof Date ? fmt(value) : String(value));
    }
  }
}

// ============================================================================
// 1. KAZMINA Margarita
// ============================================================================
async function fixKazmina() {
  console.log("\n" + "=".repeat(60));
  console.log("  KAZMINA Margarita");
  console.log("=".repeat(60));

  const f = await findForeigner("Kazmina");
  if (!f) return;
  console.log(`  Profil: id=${f.id} ${f.imie} ${f.nazwisko}`);

  showBases("Employment bases (BYŁO)", f.employmentBases);
  showBases("Residence bases (BYŁO)", f.residenceBases);

  console.log("\n  DIFF:");

  // 1. Find the real decyzja base (#1408: DL.WIIPO, 2024-01-09–2027-01-09)
  const realBase = f.employmentBases.find(b => b.dataDo && fmt(b.dataDo) === "2027-01-09" && fmt(b.dataOd) === "2024-01-09");

  // Delete all OTHER employment bases (zał. nr 1, korekty, pisma, wezwania, prośby)
  for (const b of f.employmentBases) {
    if (realBase && b.id === realBase.id) continue;
    await deleteEmploymentBase(b, "Fałszywa podstawa (z zał. nr 1, pisma, wezwania, prośby)");
  }

  // 2. Fix the real base: change type to TRC_FDK, add wynagrodzenie/wymiar
  if (realBase) {
    await updateEmploymentBase(realBase.id, {
      typ: "TRC_FDK",
      wynagrodzenie: "4242 PLN brutto",
      // wymiarCzasu: "100 godzin miesięcznie", // TODO: dodaj po migracji prisma
      rodzajUmowy: "umowa o dzieło",
      firma: "Firma Dla Każdego Sp. z o.o.",
    }, "Zmiana typu KARTA_POBYTU → TRC_FDK + uzupełnienie danych z decyzji");
  } else {
    await createEmploymentBase({
      foreignerId: f.id,
      typ: "TRC_FDK",
      status: "BRAK_DANYCH",
      dataOd: new Date(2024, 0, 9),
      dataDo: new Date(2027, 0, 9),
      firma: "Firma Dla Każdego Sp. z o.o.",
      wynagrodzenie: "4242 PLN brutto",
      // wymiarCzasu: "100 godzin miesięcznie", // TODO: dodaj po migracji prisma
      rodzajUmowy: "umowa o dzieło",
    }, "Decyzja Szefa UdSC 09.01.2024 (art. 114)");
  }

  // 3. Ensure residence base TRC_FDK exists
  const realResidence = f.residenceBases.find(b => b.typ === "TRC_FDK" && b.dataDo && fmt(b.dataDo) === "2027-01-09");
  if (!realResidence) {
    await createResidenceBase({
      foreignerId: f.id,
      typ: "TRC_FDK",
      status: "BRAK_DANYCH",
      dataOd: new Date(2024, 0, 9),
      dataDo: new Date(2027, 0, 9),
      nrDecyzji: null,
      flags: "[]",
    }, "Decyzja Szefa UdSC 09.01.2024 — podstawa pobytu");
  }

  // 4. Delete false residence bases
  const falseResidences = f.residenceBases.filter(b => {
    if (b.typ === "TRC_FDK" && b.dataDo && fmt(b.dataDo) === "2027-01-09") return false;
    if (b.typ === "POBYT_NA_PRZEDLUZENIU") return false; // stempel stays
    return true;
  });
  for (const b of falseResidences) {
    await deleteResidenceBase(b, "Fałszywa podstawa pobytu");
  }

  // 5. Stempel should be POBYT_NA_PRZEDLUZENIU in residence bases
  const hasStempel = f.residenceBases.some(b => b.typ === "POBYT_NA_PRZEDLUZENIU");
  if (!hasStempel) {
    await createResidenceBase({
      foreignerId: f.id,
      typ: "POBYT_NA_PRZEDLUZENIU",
      status: "BRAK_DANYCH",
      dataOd: new Date(2025, 10, 13),
      dataDo: null,
      flags: "[]",
    }, "Stempel 13.11.2025 — W procedurze");
  }
}

// ============================================================================
// 2. DZBOEVA Valeriya
// ============================================================================
async function fixDzboeva() {
  console.log("\n" + "=".repeat(60));
  console.log("  DZBOEVA Valeriya");
  console.log("=".repeat(60));

  const f = await findForeigner("Dzboeva");
  if (!f) return;
  console.log(`  Profil: id=${f.id} ${f.imie} ${f.nazwisko}`);

  showBases("Employment bases (BYŁO)", f.employmentBases);
  showBases("Residence bases (BYŁO)", f.residenceBases);

  console.log("\n  DIFF:");

  // 1. Delete ALL current employment bases (were wrongly typed as KARTA_POBYTU/TRC_FDK)
  for (const b of f.employmentBases) {
    if (b.typ === "OD_UCHODZCA") continue; // already correct
    await deleteEmploymentBase(b, `Zły typ: ${b.typ} → powinien być OD_UCHODZCA (swobodny dostęp)`);
  }

  // 2. Create correct employment base: OD_UCHODZCA (swobodny dostęp, bezterminowo)
  const hasCorrectEmpl = f.employmentBases.some(b => b.typ === "OD_UCHODZCA");
  if (!hasCorrectEmpl) {
    await createEmploymentBase({
      foreignerId: f.id,
      typ: "OD_UCHODZCA",
      status: "BRAK_DANYCH",
      dataOd: new Date(2023, 9, 26),
      dataDo: null, // bezterminowo
      firma: null,
      wynagrodzenie: null,
      stanowisko: null,
    }, "Status uchodźcy — swobodny dostęp do rynku pracy, bezterminowo");
  }

  // 3. Delete false residence bases, create correct one
  for (const b of f.residenceBases) {
    if (b.typ === "STATUS_UCHODZCY") continue;
    await deleteResidenceBase(b, `Zły typ: ${b.typ} → powinien być STATUS_UCHODZCY`);
  }
  const hasCorrectRes = f.residenceBases.some(b => b.typ === "STATUS_UCHODZCY");
  if (!hasCorrectRes) {
    await createResidenceBase({
      foreignerId: f.id,
      typ: "STATUS_UCHODZCY",
      status: "BRAK_DANYCH",
      dataOd: new Date(2023, 9, 26),
      dataDo: null, // bezterminowo
      flags: "[]",
    }, "Decyzja Szefa UdSC 26.10.2023 — status uchodźcy, bezterminowo");
  }

  // 4. Fix foreigner data
  const updates = {};
  if (f.imie !== "VALERIYA") updates.imie = "VALERIYA";
  if (f.nrPaszportu && /^R[RSP]\d{7}$/.test(f.nrPaszportu)) {
    // Nr karty pobytu zapisany jako nr paszportu — przenieś
    updates.nrKartyPobytu = f.nrPaszportu;
    updates.nrPaszportu = null;
  }
  if (Object.keys(updates).length > 0) {
    await updateForeigner(f.id, updates, "Korekta danych: imię z dokumentu tożsamości, nr karty w osobnym polu");
  }
}

// ============================================================================
// 3. PONA Kenias Jimmy
// ============================================================================
async function fixPona() {
  console.log("\n" + "=".repeat(60));
  console.log("  PONA Kenias Jimmy");
  console.log("=".repeat(60));

  const f = await findForeigner("Pona");
  if (!f) return;
  console.log(`  Profil: id=${f.id} ${f.imie} ${f.nazwisko}`);

  showBases("Employment bases (BYŁO)", f.employmentBases);
  showBases("Residence bases (BYŁO)", f.residenceBases);

  console.log("\n  DIFF:");

  // 1. Delete ALL employment bases — start clean with exactly 2
  for (const b of f.employmentBases) {
    await deleteEmploymentBase(b, `Usunięcie: ${b.typ} ${fmt(b.dataOd)}–${fmt(b.dataDo)} ${b.nrDecyzji || "(brak nr)"}`);
  }

  // 2. Create exactly 2 correct zezwolenia typ A
  await createEmploymentBase({
    foreignerId: f.id,
    typ: "ZEZWOLENIE_A",
    status: "BRAK_DANYCH",
    dataOd: new Date(2024, 6, 1),
    dataDo: new Date(2025, 5, 30),
    nrDecyzji: "42856/2024",
  }, "Zezwolenie typ A 42856/2024 (01.07.2024–30.06.2025)");

  await createEmploymentBase({
    foreignerId: f.id,
    typ: "ZEZWOLENIE_A",
    status: "BRAK_DANYCH",
    dataOd: new Date(2025, 10, 27),
    dataDo: new Date(2026, 10, 26),
    nrDecyzji: "76591/2025",
  }, "Zezwolenie typ A 76591/2025 (27.11.2025–26.11.2026)");

  // 3. Fix residence bases: Wiza C, NOT karta pobytu / TRC
  for (const b of f.residenceBases) {
    if (b.typ === "WIZA" && b.dataDo && fmt(b.dataDo) === "2024-05-15") continue;
    await deleteResidenceBase(b, `Fałszywa podstawa pobytu: ${b.typ}`);
  }
  const hasWiza = f.residenceBases.some(b => b.typ === "WIZA" && b.dataDo && fmt(b.dataDo) === "2024-05-15");
  if (!hasWiza) {
    await createResidenceBase({
      foreignerId: f.id,
      typ: "WIZA",
      status: "BRAK_DANYCH",
      dataOd: new Date(2024, 1, 1),
      dataDo: new Date(2024, 4, 15),
      flags: "[]",
    }, "Wiza C 01.02–15.05.2024 — tylko pobyt");
  }

  // 4. Fix data urodzenia if wrong (06.06.1964 from passport)
  if (f.dataUrodzenia && fmt(f.dataUrodzenia) !== "1964-06-06") {
    await updateForeigner(f.id, { dataUrodzenia: new Date(1964, 5, 6) }, "Poprawka daty urodzenia z paszportu");
  }
}

// ============================================================================
// 4. KLIMOVICH Nadzeya
// ============================================================================
async function fixKlimovich() {
  console.log("\n" + "=".repeat(60));
  console.log("  KLIMOVICH Nadzeya");
  console.log("=".repeat(60));

  const f = await findForeigner("Klimovich");
  if (!f) return;
  console.log(`  Profil: id=${f.id} ${f.imie} ${f.nazwisko}`);

  showBases("Employment bases (BYŁO)", f.employmentBases);
  showBases("Residence bases (BYŁO)", f.residenceBases);

  console.log("\n  DIFF:");

  // 1. Delete ALL employment bases (3 × KARTA_POBYTU from pismo/UPO/MOS)
  for (const b of f.employmentBases) {
    if (b.typ === "OD_CZLONEK_RODZINY" && !b.dataDo) continue; // correct base already exists
    await deleteEmploymentBase(b, `Fałszywa podstawa: ${b.typ} (z pisma/UPO/MOS)`);
  }

  // 2. Create correct employment base: OD_CZLONEK_RODZINY (swobodny dostęp)
  const hasCorrectEmpl = f.employmentBases.some(b => b.typ === "OD_CZLONEK_RODZINY");
  if (!hasCorrectEmpl) {
    await createEmploymentBase({
      foreignerId: f.id,
      typ: "OD_CZLONEK_RODZINY",
      status: "BRAK_DANYCH",
      dataOd: new Date(2023, 10, 16),
      dataDo: new Date(2026, 10, 16),
      firma: null,
      wynagrodzenie: null,
      stanowisko: null,
    }, "Art. 159 ust. 1 pkt 1 lit. h — połączenie z rodziną (Blue Card), swobodny dostęp");
  }

  // 3. Fix residence bases: 1 TRC_POBYT_Z_CUDZ + 1 POBYT_NA_PRZEDLUZENIU
  for (const b of f.residenceBases) {
    if (b.typ === "TRC_POBYT_Z_CUDZ" && b.dataDo && fmt(b.dataDo) === "2026-11-16") continue;
    if (b.typ === "POBYT_NA_PRZEDLUZENIU") continue;
    await deleteResidenceBase(b, `Fałszywa podstawa: ${b.typ}`);
  }

  const hasTrc = f.residenceBases.some(b => b.typ === "TRC_POBYT_Z_CUDZ" && b.dataDo && fmt(b.dataDo) === "2026-11-16");
  if (!hasTrc) {
    await createResidenceBase({
      foreignerId: f.id,
      typ: "TRC_POBYT_Z_CUDZ",
      status: "BRAK_DANYCH",
      dataOd: new Date(2023, 10, 16),
      dataDo: new Date(2026, 10, 16),
      flags: "[]",
    }, "Decyzja 16.11.2023 (art. 159 ust. 1 pkt 1 lit. h) — TRC łączenie z rodziną");
  }

  const hasStempel = f.residenceBases.some(b => b.typ === "POBYT_NA_PRZEDLUZENIU");
  if (!hasStempel) {
    await createResidenceBase({
      foreignerId: f.id,
      typ: "POBYT_NA_PRZEDLUZENIU",
      status: "BRAK_DANYCH",
      dataOd: new Date(2025, 11, 11), // 11.12.2025
      dataDo: null,
      flags: "[]",
    }, "UPO/Status MOS 11.12.2025 (WSC-II-I.6151.155880.2025) — W procedurze");
  }
}

// ============================================================================
// 5. LIPATOVA Elena
// ============================================================================
async function fixLipatova() {
  console.log("\n" + "=".repeat(60));
  console.log("  LIPATOVA Elena");
  console.log("=".repeat(60));

  const f = await findForeigner("Lipatova");
  if (!f) return;
  console.log(`  Profil: id=${f.id} ${f.imie} ${f.nazwisko}`);

  showBases("Employment bases (BYŁO)", f.employmentBases);
  showBases("Residence bases (BYŁO)", f.residenceBases);

  console.log("\n  DIFF:");

  // 1. Find the real decyzja base (#1542: DL.WIIPO, 2024-02-21–2026-12-05)
  const realBase = f.employmentBases.find(b => b.dataDo && fmt(b.dataDo) === "2026-12-05" && fmt(b.dataOd) === "2024-02-21");

  // Delete all OTHER employment bases (pisma etc.)
  for (const b of f.employmentBases) {
    if (realBase && b.id === realBase.id) continue;
    await deleteEmploymentBase(b, "Fałszywa podstawa (z pisma)");
  }

  // 2. Fix the real base: change type to TRC_FDK, add wynagrodzenie/wymiar
  if (realBase) {
    await updateEmploymentBase(realBase.id, {
      typ: "TRC_FDK",
      wynagrodzenie: "5000 PLN brutto",
      // wymiarCzasu: "50 godzin miesięcznie", // TODO: dodaj po migracji prisma
    }, "Zmiana typu KARTA_POBYTU → TRC_FDK + uzupełnienie wynagrodzenia i wymiaru");
  } else {
    await createEmploymentBase({
      foreignerId: f.id,
      typ: "TRC_FDK",
      status: "BRAK_DANYCH",
      dataOd: new Date(2024, 1, 21),
      dataDo: new Date(2026, 11, 5),
      firma: "Firma Dla Każdego Sp. z o.o.",
      wynagrodzenie: "5000 PLN brutto",
      // wymiarCzasu: "50 godzin miesięcznie", // TODO: dodaj po migracji prisma
    }, "Decyzja Szefa UdSC 21.02.2024 (art. 114) — TRC praca");
  }

  // 3. Fix residence base: change type KARTA_POBYTU → TRC_FDK
  const realRes = f.residenceBases.find(b => b.dataDo && fmt(b.dataDo) === "2026-12-05");
  for (const b of f.residenceBases) {
    if (realRes && b.id === realRes.id) continue;
    await deleteResidenceBase(b, "Fałszywa podstawa pobytu");
  }
  if (realRes && realRes.typ !== "TRC_FDK") {
    console.log(`    ${APPLY ? "AKTUALIZUJĘ" : "→ ZAKTUALIZUJĘ"} residence #${realRes.id}: typ KARTA_POBYTU → TRC_FDK`);
    if (APPLY) {
      await prisma.fdkResidenceBasis.update({ where: { id: realRes.id }, data: { typ: "TRC_FDK" } });
      await logChange(f.id, "residence_base_update", `#${realRes.id} KARTA_POBYTU`, "Zmiana typu na TRC_FDK");
    }
  } else if (!realRes) {
    await createResidenceBase({
      foreignerId: f.id,
      typ: "TRC_FDK",
      status: "BRAK_DANYCH",
      dataOd: new Date(2024, 1, 21),
      dataDo: new Date(2026, 11, 5),
      flags: "[]",
    }, "Decyzja Szefa UdSC 21.02.2024 — podstawa pobytu TRC praca");
  }
}

// ============================================================================
// MAIN
// ============================================================================
async function main() {
  console.log("=".repeat(60));
  console.log("  NAPRAWA 5 PROFILI Z KONTROLI (02.12.2026)");
  console.log(`  Tryb: ${APPLY ? "PRODUKCYJNY (--apply)" : "DRY-RUN (podgląd)"}`);
  console.log("=".repeat(60));

  await fixKazmina();
  await fixDzboeva();
  await fixPona();
  await fixKlimovich();
  await fixLipatova();

  if (!APPLY) {
    console.log("\n" + "=".repeat(60));
    console.log("  DRY-RUN ZAKOŃCZONY — sprawdź diff powyżej.");
    console.log("  Aby zastosować zmiany: node scripts/fix-audit-5-profiles.mjs --apply");
    console.log("=".repeat(60));
  } else {
    console.log("\n" + "=".repeat(60));
    console.log("  ZMIANY ZASTOSOWANE. Sprawdź profile w CRM.");
    console.log("=".repeat(60));
  }

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
