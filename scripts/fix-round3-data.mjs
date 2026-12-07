/**
 * fix-round3-data.mjs — Round 3 data fixes (04.12.2026 audit)
 *
 * Fixes:
 * 1. Sygnatura sprawy "W procedurze" for Kazmina and Klimovich
 * 2. Nr decyzji in employment bases (OD_*) from same decision
 * 3. Wiza Pony — rodzaj i numer
 * 4. Notatka przy zezwoleniu 76591/2025 (Pona)
 * 5. Pełnomocnik Klimovich — kancelaria Raczkowski
 *
 * Usage: node scripts/fix-round3-data.mjs [--apply]
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const DRY_RUN = !process.argv.includes("--apply");

async function main() {
  console.log(DRY_RUN ? "=== DRY RUN ===" : "=== APPLYING CHANGES ===");

  // ---- 1. Sygnatura sprawy Kazmina ----
  {
    const kazmina = await prisma.fdkForeigner.findFirst({
      where: { nazwisko: { contains: "Kazm" } },
      include: { residenceBases: true },
    });
    if (kazmina) {
      const proc = kazmina.residenceBases.find(rb => rb.typ === "POBYT_NA_PRZEDLUZENIU");
      if (proc && !proc.sygnatura) {
        console.log(`[Kazmina #${kazmina.id}] POBYT_NA_PRZEDLUZENIU #${proc.id}: sygnatura → WSC-II-P.6151.133032.2025`);
        if (!DRY_RUN) {
          await prisma.fdkResidenceBasis.update({
            where: { id: proc.id },
            data: { sygnatura: "WSC-II-P.6151.133032.2025" },
          });
          await prisma.fdkChangeLog.create({
            data: { foreignerId: kazmina.id, changedBy: "fix-round3-data", field: "residence_basis_sygnatura", oldValue: proc.sygnatura ?? "null", newValue: "WSC-II-P.6151.133032.2025" },
          });
        }
      } else {
        console.log(`[Kazmina] POBYT_NA_PRZEDLUZENIU ${proc ? `already has sygnatura: ${proc.sygnatura}` : "not found"}`);
      }
    }
  }

  // ---- 2. Sygnatura + pełnomocnik Klimovich ----
  {
    const klimovich = await prisma.fdkForeigner.findFirst({
      where: { nazwisko: { contains: "Klimov" } },
      include: { residenceBases: true, employmentBases: true },
    });
    if (klimovich) {
      // Sygnatura
      const proc = klimovich.residenceBases.find(rb => rb.typ === "POBYT_NA_PRZEDLUZENIU");
      if (proc) {
        const updates = {};
        if (!proc.sygnatura) {
          updates.sygnatura = "WSC-II-I.6151.155880.2025";
          console.log(`[Klimovich #${klimovich.id}] POBYT_NA_PRZEDLUZENIU #${proc.id}: sygnatura → WSC-II-I.6151.155880.2025`);
        }
        if (!proc.uwagi?.includes("Raczkowski")) {
          const newUwagi = (proc.uwagi ? proc.uwagi + "; " : "") + "Pełnomocnik: kancelaria Raczkowski";
          updates.uwagi = newUwagi;
          console.log(`[Klimovich #${klimovich.id}] POBYT_NA_PRZEDLUZENIU #${proc.id}: uwagi → "${newUwagi}"`);
        }
        if (Object.keys(updates).length > 0 && !DRY_RUN) {
          await prisma.fdkResidenceBasis.update({ where: { id: proc.id }, data: updates });
          await prisma.fdkChangeLog.create({
            data: { foreignerId: klimovich.id, changedBy: "fix-round3-data", field: "residence_basis_sygnatura", oldValue: JSON.stringify({ sygnatura: proc.sygnatura, uwagi: proc.uwagi }), newValue: JSON.stringify(updates) },
          });
        }
      }

      // Nr decyzji w podstawie pracy OD_CZLONEK_RODZINY
      const odRodzina = klimovich.employmentBases.find(b => b.typ === "OD_CZLONEK_RODZINY" || b.typ === "OD_MALZONEK_PL");
      if (odRodzina && !odRodzina.nrDecyzji) {
        console.log(`[Klimovich #${klimovich.id}] OD_CZLONEK_RODZINY #${odRodzina.id}: nrDecyzji → WSC-II-I.6151.63838.2023`);
        if (!DRY_RUN) {
          await prisma.fdkEmploymentBase.update({
            where: { id: odRodzina.id },
            data: { nrDecyzji: "WSC-II-I.6151.63838.2023" },
          });
          await prisma.fdkChangeLog.create({
            data: { foreignerId: klimovich.id, changedBy: "fix-round3-data", field: "employment_base_nr_decyzji", oldValue: "null", newValue: "WSC-II-I.6151.63838.2023" },
          });
        }
      }
    }
  }

  // ---- 3. Nr decyzji Dzboeva w OD_UCHODZCA ----
  {
    const dzboeva = await prisma.fdkForeigner.findFirst({
      where: { nazwisko: { contains: "Dzboev" }, hidden: false },
      include: { employmentBases: true },
    });
    if (dzboeva) {
      const odUch = dzboeva.employmentBases.find(b => b.typ === "OD_UCHODZCA");
      if (odUch && !odUch.nrDecyzji) {
        console.log(`[Dzboeva #${dzboeva.id}] OD_UCHODZCA #${odUch.id}: nrDecyzji → DPU.420.1751.2023`);
        if (!DRY_RUN) {
          await prisma.fdkEmploymentBase.update({
            where: { id: odUch.id },
            data: { nrDecyzji: "DPU.420.1751.2023" },
          });
          await prisma.fdkChangeLog.create({
            data: { foreignerId: dzboeva.id, changedBy: "fix-round3-data", field: "employment_base_nr_decyzji", oldValue: "null", newValue: "DPU.420.1751.2023" },
          });
        }
      }
    }
  }

  // ---- 4. Wiza Pona ----
  {
    const pona = await prisma.fdkForeigner.findFirst({
      where: { nazwisko: { contains: "Pona" } },
      include: { residenceBases: true, employmentBases: true },
    });
    if (pona) {
      // Wiza C (Schengen) nr 103672113
      const wiza = pona.residenceBases.find(rb => rb.typ === "WIZA");
      if (wiza) {
        const updates = {};
        if (!wiza.nrWizy) {
          updates.nrWizy = "103672113";
          console.log(`[Pona #${pona.id}] WIZA #${wiza.id}: nrWizy → 103672113`);
        }
        if (!wiza.uwagi?.includes("Schengen")) {
          const newUwagi = "Wiza C (Schengen)";
          updates.uwagi = newUwagi;
          console.log(`[Pona #${pona.id}] WIZA #${wiza.id}: uwagi → "${newUwagi}"`);
        }
        if (Object.keys(updates).length > 0 && !DRY_RUN) {
          await prisma.fdkResidenceBasis.update({ where: { id: wiza.id }, data: updates });
          await prisma.fdkChangeLog.create({
            data: { foreignerId: pona.id, changedBy: "fix-round3-data", field: "residence_basis_wiza", oldValue: JSON.stringify({ nrWizy: wiza.nrWizy, uwagi: wiza.uwagi }), newValue: JSON.stringify(updates) },
          });
        }
      } else {
        console.log(`[Pona #${pona.id}] WIZA residence basis not found — may need to be created`);
      }

      // Notatka przy zezwoleniu 76591/2025
      const zez = pona.employmentBases.find(b => b.nrDecyzji?.includes("76591"));
      if (zez) {
        const note = "wniosek o uchylenie z 25.11.2026";
        if (!zez.uwagi?.includes("uchylenie")) {
          const newUwagi = (zez.uwagi ? zez.uwagi + "; " : "") + note;
          console.log(`[Pona #${pona.id}] ZEZWOLENIE #${zez.id} (76591/2025): uwagi → "${newUwagi}"`);
          if (!DRY_RUN) {
            await prisma.fdkEmploymentBase.update({
              where: { id: zez.id },
              data: { uwagi: newUwagi },
            });
            await prisma.fdkChangeLog.create({
              data: { foreignerId: pona.id, changedBy: "fix-round3-data", field: "employment_base_uwagi", oldValue: zez.uwagi ?? "null", newValue: newUwagi },
            });
          }
        }
      } else {
        console.log(`[Pona #${pona.id}] Zezwolenie 76591/2025 not found`);
      }
    }
  }

  console.log("\nDone.", DRY_RUN ? "Run with --apply to execute changes." : "Changes applied.");
  await prisma.$disconnect();
}

main().catch(console.error);
