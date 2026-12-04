/**
 * Merge Dzboeva profiles: id=321 (new, correct bases) → id=512 (old, attachments+history).
 * Decision: id=512 stays as the active profile.
 *
 * Plan:
 * 1. Move correct bases (employment + residence) from #321 to #512
 * 2. Copy personal data (imie, nrKartyPobytu, nrDokumentuPodrozy, dokumentPodrozyDo) from #321 to #512
 * 3. Unhide #512 (set hidden=false)
 * 4. Hide #321 with note "Scalony z #512"
 * 5. IDEMPOTENT: skip if already done
 *
 * Usage:
 *   node scripts/fix-merge-dzboeva.mjs              # dry run
 *   node scripts/fix-merge-dzboeva.mjs --apply      # apply
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const CHANGED_BY = "fix-merge-dzboeva";

function fmt(d) { return d ? d.toISOString().slice(0, 10) : "null"; }

async function main() {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`  SCALENIE DZBOEVA: #321 → #512`);
  console.log(`  Tryb: ${APPLY ? "PRODUKCYJNY" : "DRY-RUN"}`);
  console.log(`${"=".repeat(60)}\n`);

  const src = await prisma.fdkForeigner.findUnique({
    where: { id: 321 },
    include: { employmentBases: true, residenceBases: true },
  });
  const dst = await prisma.fdkForeigner.findUnique({
    where: { id: 512 },
    include: { employmentBases: true, residenceBases: true, attachments: { select: { id: true, nazwaPliku: true } } },
  });

  if (!src || !dst) {
    console.log("  Nie znaleziono profili #321 lub #512!");
    await prisma.$disconnect();
    return;
  }

  console.log(`  ŹRÓDŁO (#321): ${src.imie} ${src.nazwisko}, hidden=${src.hidden}`);
  console.log(`    Employment: ${src.employmentBases.length}, Residence: ${src.residenceBases.length}`);
  console.log(`  CEL (#512): ${dst.imie} ${dst.nazwisko}, hidden=${dst.hidden}`);
  console.log(`    Employment: ${dst.employmentBases.length}, Residence: ${dst.residenceBases.length}`);
  console.log(`    Attachments: ${dst.attachments.length}`);

  // Check idempotency
  if (src.hidden && src.uwagi?.includes("scalony z #512")) {
    console.log("\n  Już scalono (src hidden + uwagi). Brak zmian.");
    await prisma.$disconnect();
    return;
  }

  console.log("\n  DIFF:");

  // 1. Move employment bases from #321 to #512
  for (const b of src.employmentBases) {
    // Check if #512 already has this type
    const exists = dst.employmentBases.some(d => d.typ === b.typ && fmt(d.dataOd) === fmt(b.dataOd));
    if (exists) {
      console.log(`    [SKIP] Employment ${b.typ} ${fmt(b.dataOd)} already exists on #512`);
      continue;
    }
    console.log(`    ${APPLY ? "PRZENOSZĘ" : "→ PRZENIOSĘ"} employment #${b.id} (${b.typ}) do #512`);
    if (APPLY) {
      await prisma.fdkEmploymentBase.update({ where: { id: b.id }, data: { foreignerId: 512 } });
      await prisma.fdkChangeLog.create({
        data: { foreignerId: 512, changedBy: CHANGED_BY, field: "employment_base_merge",
          oldValue: `Z profilu #321`, newValue: `Przeniesiono employment #${b.id} (${b.typ})` },
      });
    }
  }

  // 2. Move residence bases from #321 to #512
  for (const b of src.residenceBases) {
    const exists = dst.residenceBases.some(d => d.typ === b.typ && fmt(d.dataOd) === fmt(b.dataOd));
    if (exists) {
      console.log(`    [SKIP] Residence ${b.typ} ${fmt(b.dataOd)} already exists on #512`);
      continue;
    }
    console.log(`    ${APPLY ? "PRZENOSZĘ" : "→ PRZENIOSĘ"} residence #${b.id} (${b.typ}) do #512`);
    if (APPLY) {
      await prisma.fdkResidenceBasis.update({ where: { id: b.id }, data: { foreignerId: 512 } });
      await prisma.fdkChangeLog.create({
        data: { foreignerId: 512, changedBy: CHANGED_BY, field: "residence_base_merge",
          oldValue: `Z profilu #321`, newValue: `Przeniesiono residence #${b.id} (${b.typ})` },
      });
    }
  }

  // 3. Copy personal data to #512
  const updates = {};
  if (src.imie && src.imie !== dst.imie) updates.imie = src.imie;
  if (src.nrKartyPobytu && !dst.nrKartyPobytu) updates.nrKartyPobytu = src.nrKartyPobytu;
  if (src.nrDokumentuPodrozy && !dst.nrDokumentuPodrozy) updates.nrDokumentuPodrozy = src.nrDokumentuPodrozy;
  if (src.dokumentPodrozyDo && !dst.dokumentPodrozyDo) updates.dokumentPodrozyDo = src.dokumentPodrozyDo;
  if (src.dataUrodzenia && !dst.dataUrodzenia) updates.dataUrodzenia = src.dataUrodzenia;
  if (src.obywatelstwo && !dst.obywatelstwo) updates.obywatelstwo = src.obywatelstwo;

  if (Object.keys(updates).length > 0) {
    console.log(`    ${APPLY ? "AKTUALIZUJĘ" : "→ ZAKTUALIZUJĘ"} #512: ${JSON.stringify(updates, (k, v) => v instanceof Date ? fmt(v) : v)}`);
    if (APPLY) {
      await prisma.fdkForeigner.update({ where: { id: 512 }, data: updates });
      for (const [key, value] of Object.entries(updates)) {
        await prisma.fdkChangeLog.create({
          data: { foreignerId: 512, changedBy: CHANGED_BY, field: key,
            oldValue: String(dst[key] ?? "null"),
            newValue: value instanceof Date ? fmt(value) : String(value) },
        });
      }
    }
  }

  // 4. Unhide #512
  if (dst.hidden) {
    console.log(`    ${APPLY ? "ODUKRYWAM" : "→ ODUKRYJĘ"} #512 (hidden=false)`);
    if (APPLY) {
      await prisma.fdkForeigner.update({ where: { id: 512 }, data: { hidden: false } });
      await prisma.fdkChangeLog.create({
        data: { foreignerId: 512, changedBy: CHANGED_BY, field: "hidden",
          oldValue: "true", newValue: "false — scalono z #321" },
      });
    }
  }

  // 5. Hide #321 with merge note
  if (!src.hidden) {
    console.log(`    ${APPLY ? "UKRYWAM" : "→ UKRYJĘ"} #321 z adnotacją "scalony z #512"`);
    if (APPLY) {
      await prisma.fdkForeigner.update({
        where: { id: 321 },
        data: { hidden: true, uwagi: `Profil scalony z #512 (${new Date().toISOString().slice(0, 10)}). Podstawy i dane przeniesione.` },
      });
      await prisma.fdkChangeLog.create({
        data: { foreignerId: 321, changedBy: CHANGED_BY, field: "hidden",
          oldValue: "false", newValue: "true — scalony z #512, dane przeniesione" },
      });
    }
  }

  // Show final state
  if (APPLY) {
    const final512 = await prisma.fdkForeigner.findUnique({
      where: { id: 512 },
      include: { employmentBases: true, residenceBases: true },
    });
    console.log(`\n  STAN KOŃCOWY #512:`);
    console.log(`    ${final512.imie} ${final512.nazwisko}, hidden=${final512.hidden}`);
    console.log(`    Employment (${final512.employmentBases.length}):`);
    for (const b of final512.employmentBases) {
      console.log(`      #${b.id} ${b.typ} ${fmt(b.dataOd)}–${fmt(b.dataDo)} [${b.status}]`);
    }
    console.log(`    Residence (${final512.residenceBases.length}):`);
    for (const b of final512.residenceBases) {
      console.log(`      #${b.id} ${b.typ} ${fmt(b.dataOd)}–${fmt(b.dataDo)} [${b.status}]`);
    }
  } else {
    console.log(`\n  DRY-RUN. Uruchom z --apply aby zastosować.`);
  }

  await prisma.$disconnect();
}

main().catch(console.error);
