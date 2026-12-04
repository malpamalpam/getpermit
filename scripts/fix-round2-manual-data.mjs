/**
 * Round 2: manual data for 5 audit profiles.
 *
 * - Pona: notatka "wniosek o uchylenie 25.11.2026" przy 76591
 * - Klimovich: termin 07.09.2026 + pełnomocnik Raczkowski
 * - Lipatova: paszport ważny do 06.10.2026
 *
 * IDEMPOTENT.
 *
 * Usage:
 *   node scripts/fix-round2-manual-data.mjs              # dry run
 *   node scripts/fix-round2-manual-data.mjs --apply      # apply
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const CHANGED_BY = "fix-round2-manual-data";

function fmt(d) { return d ? d.toISOString().slice(0, 10) : "null"; }

async function log(foreignerId, field, oldVal, newVal) {
  if (!APPLY) return;
  await prisma.fdkChangeLog.create({
    data: { foreignerId, changedBy: CHANGED_BY, field, oldValue: oldVal, newValue: newVal },
  });
}

async function main() {
  console.log(`${"=".repeat(60)}`);
  console.log(`  DANE RĘCZNE 5 PROFILI — ${APPLY ? "APPLY" : "DRY-RUN"}`);
  console.log(`${"=".repeat(60)}\n`);

  // 1. Pona: notatka przy 76591/2025
  const pona76591 = await prisma.fdkEmploymentBase.findFirst({
    where: { foreignerId: 49, nrDecyzji: "76591/2025" },
  });
  if (pona76591) {
    const note = "Wniosek o uchylenie zezwolenia złożony 25.11.2026";
    if (!pona76591.uwagi?.includes("uchylenie")) {
      console.log(`  ${APPLY ? "DODAJĘ" : "→ DODAM"} Pona #${pona76591.id}: uwagi = "${note}"`);
      if (APPLY) {
        await prisma.fdkEmploymentBase.update({
          where: { id: pona76591.id },
          data: { uwagi: note },
        });
        await log(49, "employment_base_update", `#${pona76591.id} uwagi=null`, `uwagi="${note}"`);
      }
    } else {
      console.log(`  [SKIP] Pona #${pona76591.id}: uwagi już zawiera "uchylenie"`);
    }
  }

  // 2. Klimovich: termin decyzji + pełnomocnik w sprawie W procedurze
  const klimRes = await prisma.fdkResidenceBasis.findFirst({
    where: { foreignerId: 345, typ: "POBYT_NA_PRZEDLUZENIU" },
  });
  if (klimRes) {
    const updates = {};
    const uwagi = "Termin decyzji: 07.09.2026. Pełnomocnik: kancelaria Raczkowski.";
    if (!klimRes.uwagi?.includes("Raczkowski")) {
      updates.uwagi = uwagi;
    }
    if (Object.keys(updates).length > 0) {
      console.log(`  ${APPLY ? "UZUPEŁNIAM" : "→ UZUPEŁNIĘ"} Klimovich res #${klimRes.id}: ${JSON.stringify(updates)}`);
      if (APPLY) {
        await prisma.fdkResidenceBasis.update({ where: { id: klimRes.id }, data: updates });
        await log(345, "residence_base_update", `#${klimRes.id}`, `Termin + pełnomocnik: ${uwagi}`);
      }
    } else {
      console.log(`  [SKIP] Klimovich res #${klimRes.id}: dane już uzupełnione`);
    }
  }

  // 3. Lipatova: paszport ważny do 06.10.2026
  const lipatova = await prisma.fdkForeigner.findUnique({ where: { id: 730 } });
  if (lipatova) {
    if (!lipatova.paszportWaznyDo) {
      const paszportDo = new Date("2026-10-06T00:00:00Z");
      console.log(`  ${APPLY ? "UZUPEŁNIAM" : "→ UZUPEŁNIĘ"} Lipatova #730: paszportWaznyDo = 06.10.2026`);
      if (APPLY) {
        await prisma.fdkForeigner.update({ where: { id: 730 }, data: { paszportWaznyDo: paszportDo } });
        await log(730, "paszportWaznyDo", "null", "2026-10-06");
      }
    } else {
      console.log(`  [SKIP] Lipatova #730: paszportWaznyDo = ${fmt(lipatova.paszportWaznyDo)}`);
    }
  }

  console.log(`\n${"=".repeat(60)}`);
  console.log(APPLY ? "  ZMIANY ZASTOSOWANE." : "  DRY-RUN. Uruchom z --apply.");
  console.log(`${"=".repeat(60)}`);

  await prisma.$disconnect();
}

main().catch(console.error);
