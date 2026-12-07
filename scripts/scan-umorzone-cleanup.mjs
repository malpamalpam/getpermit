/**
 * scan-umorzone-cleanup.mjs — Scan for UMORZONE on bad OCR reads + audit profile #321.
 *
 * Reports:
 * 1. All employment bases with status UMORZONE — check if they're real legal decisions or bad reads
 * 2. Profile #321 (Dzboeva empty profile) — attachments, bases, links
 *
 * Usage:
 *   node scripts/scan-umorzone-cleanup.mjs                     → dry-run report
 *   node scripts/scan-umorzone-cleanup.mjs --apply-umorzone    → migrate UMORZONE → BLEDNY_ODCZYT
 *   node scripts/scan-umorzone-cleanup.mjs --delete-321        → delete profile #321 (after confirmation)
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY_UMORZONE = process.argv.includes("--apply-umorzone");
const DELETE_321 = process.argv.includes("--delete-321");

async function main() {
  // ---- 1. Scan UMORZONE bases ----
  console.log("=== UMORZONE BASES REPORT ===");
  const umorzBases = await prisma.fdkEmploymentBase.findMany({
    where: { status: "UMORZONE" },
    include: { foreigner: { select: { id: true, imie: true, nazwisko: true } } },
  });
  const umorzRes = await prisma.fdkResidenceBasis.findMany({
    where: { status: "UMORZONE" },
    include: { foreigner: { select: { id: true, imie: true, nazwisko: true } } },
  });

  console.log(`Employment bases with UMORZONE: ${umorzBases.length}`);
  for (const b of umorzBases) {
    console.log(`  #${b.id} [${b.typ}] ${b.foreigner.imie ?? ""} ${b.foreigner.nazwisko} (foreigner #${b.foreigner.id}) — nr: ${b.nrDecyzji ?? b.nrOswiadczenia ?? "brak"}, data: ${b.dataOd?.toISOString().slice(0, 10) ?? "?"} – ${b.dataDo?.toISOString().slice(0, 10) ?? "?"}`);
  }
  console.log(`Residence bases with UMORZONE: ${umorzRes.length}`);
  for (const b of umorzRes) {
    console.log(`  #${b.id} [${b.typ}] ${b.foreigner.imie ?? ""} ${b.foreigner.nazwisko} (foreigner #${b.foreigner.id}) — nr: ${b.nrDecyzji ?? "brak"}`);
  }

  if (APPLY_UMORZONE && umorzBases.length > 0) {
    console.log("\n=== Migrating UMORZONE → BLEDNY_ODCZYT ===");
    for (const b of umorzBases) {
      await prisma.fdkEmploymentBase.update({
        where: { id: b.id },
        data: { status: "BLEDNY_ODCZYT" },
      });
      await prisma.fdkChangeLog.create({
        data: {
          foreignerId: b.foreigner.id,
          changedBy: "scan-umorzone-cleanup",
          field: "employment_base_status",
          oldValue: "UMORZONE",
          newValue: "BLEDNY_ODCZYT (migracja z UMORZONE — nie jest decyzją prawną)",
        },
      });
      console.log(`  #${b.id} → BLEDNY_ODCZYT`);
    }
    for (const b of umorzRes) {
      await prisma.fdkResidenceBasis.update({
        where: { id: b.id },
        data: { status: "BLEDNY_ODCZYT" },
      });
      await prisma.fdkChangeLog.create({
        data: {
          foreignerId: b.foreigner.id,
          changedBy: "scan-umorzone-cleanup",
          field: "residence_basis_status",
          oldValue: "UMORZONE",
          newValue: "BLEDNY_ODCZYT (migracja z UMORZONE)",
        },
      });
      console.log(`  residence #${b.id} → BLEDNY_ODCZYT`);
    }
  }

  // ---- 2. Audit profile #321 ----
  console.log("\n=== PROFILE #321 AUDIT ===");
  const profile321 = await prisma.fdkForeigner.findUnique({
    where: { id: 321 },
    include: {
      employmentBases: true,
      residenceBases: true,
      attachments: true,
      changeLogs: { take: 5 },
      familyMembers: true,
      memberOf: true,
    },
  });

  if (!profile321) {
    console.log("Profile #321 not found (may already be deleted or different ID).");
    // Try to find Dzboeva UKRYTY profiles
    const dzboevaDups = await prisma.fdkForeigner.findMany({
      where: { nazwisko: { contains: "Dzboev" }, hidden: true },
      select: { id: true, imie: true, nazwisko: true, hidden: true },
    });
    if (dzboevaDups.length > 0) {
      console.log("Hidden Dzboeva profiles found:");
      for (const p of dzboevaDups) {
        console.log(`  #${p.id}: ${p.imie ?? ""} ${p.nazwisko} (hidden: ${p.hidden})`);
      }
    }
  } else {
    console.log(`Profile: #${profile321.id} ${profile321.imie ?? ""} ${profile321.nazwisko}`);
    console.log(`Hidden: ${profile321.hidden}`);
    console.log(`Employment bases: ${profile321.employmentBases.length}`);
    console.log(`Residence bases: ${profile321.residenceBases.length}`);
    console.log(`Attachments: ${profile321.attachments.length}`);
    console.log(`Family members: ${profile321.familyMembers.length}`);
    console.log(`Member of: ${profile321.memberOf.length}`);
    console.log(`Change logs (last 5): ${profile321.changeLogs.length}`);

    const isEmpty = profile321.employmentBases.length === 0
      && profile321.residenceBases.length === 0
      && profile321.attachments.length === 0
      && profile321.familyMembers.length === 0
      && profile321.memberOf.length === 0;

    if (isEmpty) {
      console.log("\n✓ Profile #321 is EMPTY — safe to delete.");
      if (DELETE_321) {
        await prisma.fdkForeigner.delete({ where: { id: 321 } });
        console.log("Profile #321 deleted.");
      } else {
        console.log("Run with --delete-321 to delete.");
      }
    } else {
      console.log("\n✗ Profile #321 has data — NOT safe to delete. Review manually.");
    }
  }

  console.log("\nDone.");
  await prisma.$disconnect();
}

main().catch(console.error);
