/**
 * Round 2 cleanup — fix issues found by verify-sync-rules.mjs:
 *
 * 1. Clear stale "INNA OSOBA" flags on Kazmina diplomas and Pona PIO
 * 2. Remove old incorrect bases from Dzboeva #512
 * 3. Fill missing data (nrDecyzji, wynagrodzenie, firma)
 *
 * IDEMPOTENT: safe to run multiple times.
 *
 * Usage:
 *   node scripts/fix-round2-cleanup.mjs              # dry run
 *   node scripts/fix-round2-cleanup.mjs --apply      # apply
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const CHANGED_BY = "fix-round2-cleanup";

function fmt(d) { return d ? d.toISOString().slice(0, 10) : "null"; }

async function log(foreignerId, field, oldVal, newVal) {
  if (!APPLY) return;
  await prisma.fdkChangeLog.create({
    data: { foreignerId, changedBy: CHANGED_BY, field, oldValue: oldVal, newValue: newVal },
  });
}

async function main() {
  console.log("=".repeat(60));
  console.log(`  ROUND 2 CLEANUP — ${APPLY ? "APPLY" : "DRY-RUN"}`);
  console.log("=".repeat(60));

  // ============================================================
  // 1. Clear stale INNA OSOBA flags
  // ============================================================
  console.log("\n--- 1. Czyszczenie starych flag INNA OSOBA ---\n");

  const innaOsobaAttachments = await prisma.fdkAttachment.findMany({
    where: {
      opis: { startsWith: "⚠" },
      foreignerId: { in: [322, 49] }, // Kazmina, Pona
    },
    select: { id: true, foreignerId: true, nazwaPliku: true, opis: true },
  });

  for (const att of innaOsobaAttachments) {
    if (!att.opis?.includes("Dokument innej osoby")) continue;

    // Check: is this actually own document? (Kazmina diplomas, Pona PIO)
    const fn = att.nazwaPliku.toLowerCase();
    const isOwnDoc = fn.includes("kazmina") || fn.includes("pona") || fn.includes("pio");
    if (!isOwnDoc) {
      console.log(`  [SKIP] #${att.id} "${att.nazwaPliku}" — może być prawdziwie innej osoby`);
      continue;
    }

    console.log(`  ${APPLY ? "CZYSZCZĘ" : "→ WYCZYSZCZĘ"} #${att.id} "${att.nazwaPliku}": ${att.opis}`);
    if (APPLY) {
      await prisma.fdkAttachment.update({ where: { id: att.id }, data: { opis: null } });
      await log(att.foreignerId, "attachment_inna_osoba_clear", att.opis, `Wyczyszczono fałszywą flagę INNA OSOBA (round 2 cleanup)`);
    }
  }

  // ============================================================
  // 2. Dzboeva #512 — archive old incorrect bases
  // ============================================================
  console.log("\n--- 2. Dzboeva #512 — archiwizacja starych bases ---\n");

  const dzboeva = await prisma.fdkForeigner.findUnique({
    where: { id: 512 },
    include: { employmentBases: true, residenceBases: true },
  });

  if (dzboeva) {
    // Employment: keep only OD_UCHODZCA
    for (const b of dzboeva.employmentBases) {
      if (b.typ === "OD_UCHODZCA") continue;
      console.log(`  ${APPLY ? "ARCHIWIZUJĘ" : "→ ZARCHIWIZUJĘ"} empl #${b.id} (${b.typ}) — stary błędny typ`);
      if (APPLY) {
        await prisma.fdkEmploymentBase.update({
          where: { id: b.id },
          data: { status: "UMORZONE", uwagi: `[round2] Zarchiwizowano: stary błędny typ ${b.typ}, powinien być OD_UCHODZCA. ${b.uwagi || ""}`.trim() },
        });
        await log(512, "employment_base_archive", `#${b.id} ${b.typ}`, `Zarchiwizowano (UMORZONE): stary błędny typ`);
      }
    }

    // Residence: keep only STATUS_UCHODZCY
    for (const b of dzboeva.residenceBases) {
      if (b.typ === "STATUS_UCHODZCY") continue;
      console.log(`  ${APPLY ? "ARCHIWIZUJĘ" : "→ ZARCHIWIZUJĘ"} res #${b.id} (${b.typ}) — stary błędny typ`);
      if (APPLY) {
        await prisma.fdkResidenceBasis.update({
          where: { id: b.id },
          data: { status: "UMORZONE", uwagi: `[round2] Zarchiwizowano: stary błędny typ ${b.typ}, powinien być STATUS_UCHODZCY. ${b.uwagi || ""}`.trim() },
        });
        await log(512, "residence_base_archive", `#${b.id} ${b.typ}`, `Zarchiwizowano (UMORZONE): stary błędny typ`);
      }
    }

    // Fill nrDecyzji on STATUS_UCHODZCY residence base
    const correctRes = dzboeva.residenceBases.find(b => b.typ === "STATUS_UCHODZCY");
    if (correctRes && !correctRes.nrDecyzji) {
      console.log(`  ${APPLY ? "UZUPEŁNIAM" : "→ UZUPEŁNIĘ"} res #${correctRes.id}: nrDecyzji = DPU.420.1751.2023`);
      if (APPLY) {
        await prisma.fdkResidenceBasis.update({ where: { id: correctRes.id }, data: { nrDecyzji: "DPU.420.1751.2023" } });
        await log(512, "residence_base_update", `#${correctRes.id} nrDecyzji=null`, `nrDecyzji=DPU.420.1751.2023`);
      }
    }
  }

  // ============================================================
  // 3. Fill missing data on other profiles
  // ============================================================
  console.log("\n--- 3. Uzupełnianie brakujących danych ---\n");

  // Kazmina res #437: nrDecyzji
  const kazminaRes = await prisma.fdkResidenceBasis.findFirst({
    where: { foreignerId: 322, typ: "TRC_FDK", nrDecyzji: null },
  });
  if (kazminaRes) {
    console.log(`  ${APPLY ? "UZUPEŁNIAM" : "→ UZUPEŁNIĘ"} Kazmina res #${kazminaRes.id}: nrDecyzji = DL.WIIPO.4100.16741.2023/IKS`);
    if (APPLY) {
      await prisma.fdkResidenceBasis.update({ where: { id: kazminaRes.id }, data: { nrDecyzji: "DL.WIIPO.4100.16741.2023/IKS" } });
      await log(322, "residence_base_update", `#${kazminaRes.id} nrDecyzji=null`, `nrDecyzji=DL.WIIPO.4100.16741.2023/IKS`);
    }
  }

  // Klimovich res #439: nrDecyzji
  const klimRes = await prisma.fdkResidenceBasis.findFirst({
    where: { foreignerId: 345, typ: "TRC_POBYT_Z_CUDZ", nrDecyzji: null },
  });
  if (klimRes) {
    console.log(`  ${APPLY ? "UZUPEŁNIAM" : "→ UZUPEŁNIĘ"} Klimovich res #${klimRes.id}: nrDecyzji = WSC-II-I.6151.63838.2023`);
    if (APPLY) {
      await prisma.fdkResidenceBasis.update({ where: { id: klimRes.id }, data: { nrDecyzji: "WSC-II-I.6151.63838.2023" } });
      await log(345, "residence_base_update", `#${klimRes.id} nrDecyzji=null`, `nrDecyzji=WSC-II-I.6151.63838.2023`);
    }
  }

  // Pona empl: wynagrodzenie + firma
  const FDK_NAME = "Fundacja Firma Dla Każdego, ul. Lwowska 5 lok. 15, 00-660 Warszawa";
  const ponaEmpl = await prisma.fdkEmploymentBase.findMany({
    where: { foreignerId: 49, typ: "ZEZWOLENIE_A" },
  });
  for (const b of ponaEmpl) {
    const updates = {};
    if (!b.firma) updates.firma = FDK_NAME;
    if (!b.wynagrodzenie) {
      if (b.nrDecyzji === "42856/2024") updates.wynagrodzenie = "4530 PLN brutto";
      else if (b.nrDecyzji === "76591/2025") updates.wynagrodzenie = "4666 PLN brutto";
    }
    if (!b.wymiarCzasu) updates.wymiarCzasu = "100 godzin miesięcznie";
    if (!b.rodzajUmowy) updates.rodzajUmowy = "umowa o dzieło";
    if (!b.stanowisko) {
      if (b.nrDecyzji === "42856/2024") updates.stanowisko = "twórca podcastów edukacyjnych z języka angielskiego";
      else if (b.nrDecyzji === "76591/2025") updates.stanowisko = "stworzenie podcastów edukacyjnych z języka angielskiego";
    }

    if (Object.keys(updates).length > 0) {
      console.log(`  ${APPLY ? "UZUPEŁNIAM" : "→ UZUPEŁNIĘ"} Pona empl #${b.id} (${b.nrDecyzji}): ${JSON.stringify(updates)}`);
      if (APPLY) {
        await prisma.fdkEmploymentBase.update({ where: { id: b.id }, data: updates });
        await log(49, "employment_base_update", `#${b.id} ${b.nrDecyzji}`, `Uzupełniono: ${Object.keys(updates).join(", ")}`);
      }
    }
  }

  // Kazmina empl: popraw firmę na prawidłową nazwę FDK
  const kazminaEmpl = await prisma.fdkEmploymentBase.findFirst({
    where: { foreignerId: 322, typ: "TRC_FDK" },
  });
  if (kazminaEmpl && kazminaEmpl.firma && kazminaEmpl.firma.includes("Sp. z o.o")) {
    console.log(`  ${APPLY ? "POPRAWIAM" : "→ POPRAWIĘ"} Kazmina empl #${kazminaEmpl.id}: firma → Fundacja (nie Sp. z o.o.)`);
    if (APPLY) {
      await prisma.fdkEmploymentBase.update({ where: { id: kazminaEmpl.id }, data: { firma: FDK_NAME } });
      await log(322, "employment_base_update", `#${kazminaEmpl.id} firma=${kazminaEmpl.firma}`, `firma=${FDK_NAME}`);
    }
  }

  console.log("\n" + "=".repeat(60));
  console.log(APPLY ? "  ZMIANY ZASTOSOWANE." : "  DRY-RUN. Uruchom z --apply aby zastosować.");
  console.log("=".repeat(60));

  await prisma.$disconnect();
}

main().catch(console.error);
