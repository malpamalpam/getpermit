/**
 * check-pona-hidden.mjs — Check why Pona (#49) is hidden + scan for others hidden by round 3 scripts.
 *
 * Usage: node scripts/check-pona-hidden.mjs [--restore-pona]
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const RESTORE = process.argv.includes("--restore-pona");

async function main() {
  // 1. Check Pona
  const pona = await prisma.fdkForeigner.findUnique({
    where: { id: 49 },
    select: { id: true, imie: true, nazwisko: true, hidden: true },
  });
  console.log("=== PONA #49 ===");
  console.log(pona ? `${pona.imie} ${pona.nazwisko}, hidden: ${pona.hidden}` : "NOT FOUND");

  // Check change logs for hidden changes
  const hiddenLogs = await prisma.fdkChangeLog.findMany({
    where: { foreignerId: 49, field: { contains: "hidden" } },
    orderBy: { changedAt: "desc" },
    take: 10,
  });
  console.log(`\nHidden-related change logs (${hiddenLogs.length}):`);
  for (const log of hiddenLogs) {
    console.log(`  ${log.changedAt.toISOString()} by ${log.changedBy}: ${log.oldValue} → ${log.newValue}`);
  }

  // Check ALL change logs for Pona around round 3 (Dec 7, 2026)
  const recentLogs = await prisma.fdkChangeLog.findMany({
    where: {
      foreignerId: 49,
      changedAt: { gte: new Date("2026-12-06T00:00:00Z") },
    },
    orderBy: { changedAt: "desc" },
  });
  console.log(`\nAll change logs since Dec 6 (${recentLogs.length}):`);
  for (const log of recentLogs) {
    console.log(`  ${log.changedAt.toISOString()} [${log.field}] by ${log.changedBy}: ${log.oldValue?.slice(0, 80) ?? "null"} → ${log.newValue?.slice(0, 80) ?? "null"}`);
  }

  // 2. Scan: who else was hidden by round 3 scripts?
  console.log("\n=== SCAN: Hidden by round 3 scripts ===");
  const scriptHiddenLogs = await prisma.fdkChangeLog.findMany({
    where: {
      field: { contains: "hidden" },
      changedBy: { in: ["fix-round3-data", "scan-uppercase-names", "scan-umorzone-cleanup", "normalize-companies", "cleanup-attachments"] },
    },
    include: { foreigner: { select: { id: true, imie: true, nazwisko: true, hidden: true } } },
  });
  if (scriptHiddenLogs.length > 0) {
    console.log(`Found ${scriptHiddenLogs.length} hidden changes by scripts:`);
    for (const log of scriptHiddenLogs) {
      console.log(`  #${log.foreigner?.id} ${log.foreigner?.imie ?? ""} ${log.foreigner?.nazwisko}: ${log.changedBy} at ${log.changedAt.toISOString()}`);
    }
  } else {
    console.log("No foreigners were hidden by round 3 scripts.");
  }

  // 3. Also check: uppercase script may have modified Pona's name, triggering some side effect
  const nameChanges = await prisma.fdkChangeLog.findMany({
    where: { foreignerId: 49, field: "name_titlecase" },
  });
  if (nameChanges.length > 0) {
    console.log("\nName titlecase changes on Pona:");
    for (const log of nameChanges) {
      console.log(`  ${log.changedAt.toISOString()}: ${log.oldValue} → ${log.newValue}`);
    }
  }

  // 4. Scan: ALL foreigners hidden without changelog entry
  console.log("\n=== SCAN: Hidden without changelog entry ===");
  const allHidden = await prisma.fdkForeigner.findMany({
    where: { hidden: true },
    select: { id: true, imie: true, nazwisko: true },
  });
  for (const h of allHidden) {
    const hasLog = await prisma.fdkChangeLog.findFirst({
      where: { foreignerId: h.id, field: "hidden" },
    });
    if (!hasLog) {
      console.log(`  #${h.id} ${h.imie ?? ""} ${h.nazwisko} — hidden WITHOUT changelog entry`);
    }
  }

  // 5. Restore if requested
  if (RESTORE && pona?.hidden) {
    console.log("\n=== RESTORING PONA #49 as active ===");
    await prisma.fdkForeigner.update({ where: { id: 49 }, data: { hidden: false } });
    await prisma.fdkChangeLog.create({
      data: {
        foreignerId: 49,
        changedBy: "check-pona-hidden",
        field: "hidden",
        oldValue: "true",
        newValue: "false (restored — hidden by error in round 3)",
      },
    });
    console.log("Done. Pona #49 is now active.");
  }

  await prisma.$disconnect();
}

main().catch(console.error);
