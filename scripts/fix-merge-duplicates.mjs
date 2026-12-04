/**
 * Merge duplicate profiles found by scan-duplicate-profiles.mjs:
 *
 * 1. Daniels Florence Kuwani: #29 (84 zał., 5 podst.) ← keeps, #1111 (empty) → hide
 * 2. Mkhwanazi Gugulethu Khethiwe: #575 (53 zał., 4 podst., UKRYTY) ← keeps, #1119 (empty) → hide
 *
 * Pattern: keep profile with data, hide empty one with merge note.
 * Move any bases/data from empty to full if present.
 * IDEMPOTENT.
 *
 * Usage:
 *   node scripts/fix-merge-duplicates.mjs              # dry run
 *   node scripts/fix-merge-duplicates.mjs --apply      # apply
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const CHANGED_BY = "fix-merge-duplicates";

function fmt(d) { return d ? d.toISOString().slice(0, 10) : "null"; }

async function log(foreignerId, field, oldVal, newVal) {
  if (!APPLY) return;
  await prisma.fdkChangeLog.create({
    data: { foreignerId, changedBy: CHANGED_BY, field, oldValue: oldVal, newValue: newVal },
  });
}

async function mergeProfiles(keepId, hideId, label) {
  console.log(`\n--- ${label} ---`);

  const keep = await prisma.fdkForeigner.findUnique({
    where: { id: keepId },
    include: { employmentBases: true, residenceBases: true, attachments: { select: { id: true } } },
  });
  const hide = await prisma.fdkForeigner.findUnique({
    where: { id: hideId },
    include: { employmentBases: true, residenceBases: true, attachments: { select: { id: true } } },
  });

  if (!keep || !hide) {
    console.log(`  Nie znaleziono profili #${keepId} lub #${hideId}!`);
    return;
  }

  console.log(`  ZOSTAJE: #${keepId} ${keep.imie ?? ""} ${keep.nazwisko} — ${keep.attachments.length} zał., ${keep.employmentBases.length} empl, hidden=${keep.hidden}`);
  console.log(`  UKRYJE:  #${hideId} ${hide.imie ?? ""} ${hide.nazwisko} — ${hide.attachments.length} zał., ${hide.employmentBases.length} empl, hidden=${hide.hidden}`);

  // Idempotency check
  if (hide.hidden && hide.uwagi?.includes(`scalony z #${keepId}`)) {
    console.log(`  Już scalono. Brak zmian.`);
    return;
  }

  // Move employment bases from hide → keep
  for (const b of hide.employmentBases) {
    const exists = keep.employmentBases.some(k => k.typ === b.typ && fmt(k.dataOd) === fmt(b.dataOd));
    if (exists) {
      console.log(`    [SKIP] empl #${b.id} (${b.typ}) — już istnieje na #${keepId}`);
      continue;
    }
    console.log(`    ${APPLY ? "PRZENOSZĘ" : "→ PRZENIOSĘ"} empl #${b.id} (${b.typ}) do #${keepId}`);
    if (APPLY) {
      await prisma.fdkEmploymentBase.update({ where: { id: b.id }, data: { foreignerId: keepId } });
      await log(keepId, "employment_base_merge", `Z #${hideId}`, `Przeniesiono #${b.id} (${b.typ})`);
    }
  }

  // Move residence bases from hide → keep
  for (const b of hide.residenceBases) {
    const exists = keep.residenceBases.some(k => k.typ === b.typ && fmt(k.dataOd) === fmt(b.dataOd));
    if (exists) {
      console.log(`    [SKIP] res #${b.id} (${b.typ}) — już istnieje na #${keepId}`);
      continue;
    }
    console.log(`    ${APPLY ? "PRZENOSZĘ" : "→ PRZENIOSĘ"} res #${b.id} (${b.typ}) do #${keepId}`);
    if (APPLY) {
      await prisma.fdkResidenceBasis.update({ where: { id: b.id }, data: { foreignerId: keepId } });
      await log(keepId, "residence_base_merge", `Z #${hideId}`, `Przeniesiono #${b.id} (${b.typ})`);
    }
  }

  // Move attachments from hide → keep
  for (const a of hide.attachments) {
    console.log(`    ${APPLY ? "PRZENOSZĘ" : "→ PRZENIOSĘ"} attachment #${a.id} do #${keepId}`);
    if (APPLY) {
      await prisma.fdkAttachment.update({ where: { id: a.id }, data: { foreignerId: keepId } });
    }
  }

  // Copy personal data if keep is missing it
  const updates = {};
  if (hide.imie && !keep.imie) updates.imie = hide.imie;
  if (hide.dataUrodzenia && !keep.dataUrodzenia) updates.dataUrodzenia = hide.dataUrodzenia;
  if (hide.obywatelstwo && !keep.obywatelstwo) updates.obywatelstwo = hide.obywatelstwo;
  if (hide.nrPaszportu && !keep.nrPaszportu) updates.nrPaszportu = hide.nrPaszportu;
  if (hide.nrKartyPobytu && !keep.nrKartyPobytu) updates.nrKartyPobytu = hide.nrKartyPobytu;
  if (hide.nrDokumentuPodrozy && !keep.nrDokumentuPodrozy) updates.nrDokumentuPodrozy = hide.nrDokumentuPodrozy;
  if (Object.keys(updates).length > 0) {
    console.log(`    ${APPLY ? "KOPIUJĘ" : "→ SKOPIUJĘ"} dane: ${JSON.stringify(updates, (k, v) => v instanceof Date ? fmt(v) : v)}`);
    if (APPLY) {
      await prisma.fdkForeigner.update({ where: { id: keepId }, data: updates });
      for (const [key, value] of Object.entries(updates)) {
        await log(keepId, key, "null", value instanceof Date ? fmt(value) : String(value));
      }
    }
  }

  // Unhide keep if hidden
  if (keep.hidden) {
    console.log(`    ${APPLY ? "ODUKRYWAM" : "→ ODUKRYJĘ"} #${keepId}`);
    if (APPLY) {
      await prisma.fdkForeigner.update({ where: { id: keepId }, data: { hidden: false } });
      await log(keepId, "hidden", "true", `false — scalono z #${hideId}`);
    }
  }

  // Hide the duplicate
  if (!hide.hidden || !hide.uwagi?.includes(`scalony z #${keepId}`)) {
    console.log(`    ${APPLY ? "UKRYWAM" : "→ UKRYJĘ"} #${hideId} z adnotacją`);
    if (APPLY) {
      await prisma.fdkForeigner.update({
        where: { id: hideId },
        data: {
          hidden: true,
          uwagi: `Profil scalony z #${keepId} (${new Date().toISOString().slice(0, 10)}). Dane przeniesione.${hide.uwagi ? " " + hide.uwagi : ""}`,
        },
      });
      await log(hideId, "hidden", String(hide.hidden), `true — scalony z #${keepId}`);
    }
  }
}

async function main() {
  console.log("=".repeat(60));
  console.log(`  SCALENIE DUPLIKATÓW — ${APPLY ? "APPLY" : "DRY-RUN"}`);
  console.log("=".repeat(60));

  // 1. Daniels: #29 (data) keeps, #1111 (empty) hides
  await mergeProfiles(29, 1111, "Daniels Florence Kuwani (#29 ← #1111)");

  // 2. Mkhwanazi: #575 (data, hidden) keeps + unhide, #1119 (empty) hides
  await mergeProfiles(575, 1119, "Mkhwanazi Gugulethu Khethiwe (#575 ← #1119)");

  console.log("\n" + "=".repeat(60));
  console.log(APPLY ? "  ZMIANY ZASTOSOWANE." : "  DRY-RUN. Uruchom z --apply.");
  console.log("=".repeat(60));

  await prisma.$disconnect();
}

main().catch(console.error);
