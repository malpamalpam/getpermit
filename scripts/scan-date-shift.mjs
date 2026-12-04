/**
 * Scan and fix timezone-shifted dates in FDK tables.
 *
 * Problem: Some dates were saved as midnight CET/CEST instead of midnight UTC,
 * resulting in UTC times like 22:00 or 23:00 the previous day.
 * E.g. 2025-03-15 00:00 CET -> stored as 2025-03-14 23:00 UTC.
 *
 * Two approaches:
 *   1. Changelog-based: compare FdkChangeLog date values with actual DB values
 *   2. Direct scan: find all date fields with UTC hour = 22 or 23 (should be 00)
 *
 * Usage:
 *   node scripts/scan-date-shift.mjs              # dry run — CSV report
 *   node scripts/scan-date-shift.mjs --apply      # fix shifted dates
 *   node scripts/scan-date-shift.mjs --changelog  # also run changelog comparison
 */

import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const APPLY = process.argv.includes("--apply");
const RUN_CHANGELOG = process.argv.includes("--changelog");
const CHANGED_BY = "scan-date-shift";

// ============================================================================
// Helpers
// ============================================================================

function fmt(d) {
  return d ? d.toISOString().slice(0, 10) : "null";
}

function fmtFull(d) {
  return d ? d.toISOString() : "null";
}

/** Check if a Date has UTC hour 22 or 23 (= midnight CET/CEST stored wrong) */
function isShifted(d) {
  if (!d) return false;
  const h = d.getUTCHours();
  return h === 22 || h === 23;
}

/** Correct a shifted date: round up to next day at 00:00 UTC */
function correctDate(d) {
  const corrected = new Date(d);
  corrected.setUTCDate(corrected.getUTCDate() + 1);
  corrected.setUTCHours(0, 0, 0, 0);
  return corrected;
}

/** Check if date is already correct (hour = 0) */
function isCorrect(d) {
  if (!d) return true;
  return d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
}

// ============================================================================
// APPROACH 1: Direct scan of date fields (primary approach)
// ============================================================================

const CSV_HEADER = "id,table,field,currentDate,currentUTC,expectedDate,foreignerId,foreignerName";

async function scanDirectDateFields() {
  const results = [];

  // --- FdkForeigner date fields ---
  console.log("Scanning FdkForeigner...");
  const foreigners = await prisma.fdkForeigner.findMany({
    select: {
      id: true,
      nazwisko: true,
      imie: true,
      dataUrodzenia: true,
      paszportWaznyOd: true,
      paszportWaznyDo: true,
      dokumentPodrozyDo: true,
      decyzjaPobytowaDo: true,
      wizaDo: true,
      upoDoreczone: true,
    },
  });

  const foreignerDateFields = [
    "dataUrodzenia", "paszportWaznyOd", "paszportWaznyDo",
    "dokumentPodrozyDo", "decyzjaPobytowaDo", "wizaDo", "upoDoreczone",
  ];

  for (const f of foreigners) {
    for (const field of foreignerDateFields) {
      const val = f[field];
      if (val && isShifted(val)) {
        results.push({
          id: f.id,
          table: "FdkForeigner",
          field,
          currentDate: fmt(val),
          currentUTC: fmtFull(val),
          expectedDate: fmt(correctDate(val)),
          foreignerId: f.id,
          foreignerName: `${f.imie || ""} ${f.nazwisko}`.trim(),
        });
      }
    }
  }

  // --- FdkEmploymentBase date fields ---
  console.log("Scanning FdkEmploymentBase...");
  const empBases = await prisma.fdkEmploymentBase.findMany({
    select: {
      id: true,
      foreignerId: true,
      typ: true,
      dataOd: true,
      dataDo: true,
      powiadomienieDo: true,
      podjeciePracyData: true,
      dataStartu: true,
      dataZlozenia: true,
      decyzjaOdebrana: true,
      dataPodjecia: true,
      reminderDate: true,
      dataZgloszeniaUmowy: true,
      dataPodjPracy: true,
      dataNiepodjPracy: true,
      dataZakPracy: true,
      foreigner: { select: { nazwisko: true, imie: true } },
    },
  });

  const empDateFields = [
    "dataOd", "dataDo", "powiadomienieDo", "podjeciePracyData",
    "dataStartu", "dataZlozenia", "decyzjaOdebrana", "dataPodjecia",
    "reminderDate", "dataZgloszeniaUmowy", "dataPodjPracy",
    "dataNiepodjPracy", "dataZakPracy",
  ];

  for (const b of empBases) {
    for (const field of empDateFields) {
      const val = b[field];
      if (val && isShifted(val)) {
        results.push({
          id: b.id,
          table: "FdkEmploymentBase",
          field,
          currentDate: fmt(val),
          currentUTC: fmtFull(val),
          expectedDate: fmt(correctDate(val)),
          foreignerId: b.foreignerId,
          foreignerName: `${b.foreigner.imie || ""} ${b.foreigner.nazwisko}`.trim(),
        });
      }
    }
  }

  // --- FdkResidenceBasis date fields ---
  console.log("Scanning FdkResidenceBasis...");
  const resBases = await prisma.fdkResidenceBasis.findMany({
    select: {
      id: true,
      foreignerId: true,
      typ: true,
      dataOd: true,
      dataDo: true,
      kartaPobytuWaznaDo: true,
      dataOstatecznosci: true,
      foreigner: { select: { nazwisko: true, imie: true } },
    },
  });

  const resDateFields = ["dataOd", "dataDo", "kartaPobytuWaznaDo", "dataOstatecznosci"];

  for (const b of resBases) {
    for (const field of resDateFields) {
      const val = b[field];
      if (val && isShifted(val)) {
        results.push({
          id: b.id,
          table: "FdkResidenceBasis",
          field,
          currentDate: fmt(val),
          currentUTC: fmtFull(val),
          expectedDate: fmt(correctDate(val)),
          foreignerId: b.foreignerId,
          foreignerName: `${b.foreigner.imie || ""} ${b.foreigner.nazwisko}`.trim(),
        });
      }
    }
  }

  return results;
}

// ============================================================================
// APPROACH 2: Changelog-based comparison (optional, with --changelog)
// ============================================================================

async function scanChangelog() {
  const results = [];
  const dateRegex = /(\d{4}-\d{2}-\d{2})/;

  console.log("Scanning FdkChangeLog for date entries...");

  const changelogFields = [
    "dataUrodzenia", "dataOd", "dataDo", "paszportWaznyDo", "decyzjaPobytowaDo",
  ];

  const logs = await prisma.fdkChangeLog.findMany({
    where: {
      OR: [
        { field: "scrape" },
        { field: "residence_base" },
        { field: { startsWith: "employment_base" } },
        { field: { in: changelogFields } },
      ],
    },
    orderBy: { changedAt: "desc" },
  });

  console.log(`  Found ${logs.length} changelog entries to inspect.`);

  for (const log of logs) {
    if (!log.newValue) continue;
    const match = log.newValue.match(dateRegex);
    if (!match) continue;

    const changelogDateStr = match[1];
    const changelogDate = new Date(changelogDateStr + "T00:00:00.000Z");

    // Determine which table/field to check
    let table = null;
    let recordId = null;
    let dbDate = null;

    if (changelogFields.includes(log.field)) {
      // Direct field on FdkForeigner
      table = "FdkForeigner";
      try {
        const f = await prisma.fdkForeigner.findUnique({
          where: { id: log.foreignerId },
          select: { [log.field]: true },
        });
        if (f) {
          dbDate = f[log.field];
          recordId = log.foreignerId;
        }
      } catch { /* field may not exist on this table */ }
    }

    if (!dbDate) continue;
    if (!dbDate || !(dbDate instanceof Date)) continue;

    // Check if shifted by exactly 1 day
    const diffMs = changelogDate.getTime() - dbDate.getTime();
    const diffHours = diffMs / (1000 * 60 * 60);

    if (diffHours >= 1 && diffHours <= 2) {
      // DB is 1-2 hours behind = shifted by timezone
      results.push({
        id: recordId,
        table,
        field: log.field,
        currentDate: fmt(dbDate),
        currentUTC: fmtFull(dbDate),
        expectedDate: changelogDateStr,
        foreignerId: log.foreignerId,
        foreignerName: `(changelog #${log.id})`,
        source: `changelog #${log.id}: ${log.changedBy} @ ${log.changedAt.toISOString()}`,
      });
    }
  }

  return results;
}

// ============================================================================
// Apply fixes
// ============================================================================

async function applyFixes(results) {
  let fixed = 0;
  let skipped = 0;

  for (const r of results) {
    const correctedDate = new Date(r.expectedDate + "T00:00:00.000Z");

    try {
      if (r.table === "FdkForeigner") {
        // Re-read current value to ensure idempotency
        const current = await prisma.fdkForeigner.findUnique({
          where: { id: r.id },
          select: { [r.field]: true },
        });
        if (!current || !current[r.field] || isCorrect(current[r.field])) {
          skipped++;
          continue;
        }
        await prisma.fdkForeigner.update({
          where: { id: r.id },
          data: { [r.field]: correctedDate },
        });
        await prisma.fdkChangeLog.create({
          data: {
            foreignerId: r.foreignerId,
            changedBy: CHANGED_BY,
            field: r.field,
            oldValue: fmtFull(current[r.field]),
            newValue: correctedDate.toISOString(),
          },
        });
        fixed++;
      } else if (r.table === "FdkEmploymentBase") {
        const current = await prisma.fdkEmploymentBase.findUnique({
          where: { id: r.id },
          select: { [r.field]: true, foreignerId: true },
        });
        if (!current || !current[r.field] || isCorrect(current[r.field])) {
          skipped++;
          continue;
        }
        await prisma.fdkEmploymentBase.update({
          where: { id: r.id },
          data: { [r.field]: correctedDate },
        });
        await prisma.fdkChangeLog.create({
          data: {
            foreignerId: current.foreignerId,
            changedBy: CHANGED_BY,
            field: `employment_base_${r.field}`,
            oldValue: fmtFull(current[r.field]),
            newValue: correctedDate.toISOString(),
          },
        });
        fixed++;
      } else if (r.table === "FdkResidenceBasis") {
        const current = await prisma.fdkResidenceBasis.findUnique({
          where: { id: r.id },
          select: { [r.field]: true, foreignerId: true },
        });
        if (!current || !current[r.field] || isCorrect(current[r.field])) {
          skipped++;
          continue;
        }
        await prisma.fdkResidenceBasis.update({
          where: { id: r.id },
          data: { [r.field]: correctedDate },
        });
        await prisma.fdkChangeLog.create({
          data: {
            foreignerId: current.foreignerId,
            changedBy: CHANGED_BY,
            field: `residence_base_${r.field}`,
            oldValue: fmtFull(current[r.field]),
            newValue: correctedDate.toISOString(),
          },
        });
        fixed++;
      }
    } catch (err) {
      console.error(`  ERROR fixing ${r.table} #${r.id}.${r.field}: ${err.message}`);
    }
  }

  return { fixed, skipped };
}

// ============================================================================
// Main
// ============================================================================

async function main() {
  console.log("=".repeat(60));
  console.log("  SCAN DATE SHIFT — timezone-shifted dates");
  console.log(`  Mode: ${APPLY ? "APPLY (fixing dates)" : "DRY-RUN (report only)"}`);
  console.log("=".repeat(60));
  console.log();

  // --- Approach 1: Direct scan ---
  console.log("--- APPROACH 1: Direct scan (UTC hour = 22 or 23) ---");
  const directResults = await scanDirectDateFields();
  console.log(`  Found ${directResults.length} shifted date(s).\n`);

  // --- Approach 2: Changelog (optional) ---
  let changelogResults = [];
  if (RUN_CHANGELOG) {
    console.log("--- APPROACH 2: Changelog comparison ---");
    changelogResults = await scanChangelog();
    console.log(`  Found ${changelogResults.length} shifted date(s) via changelog.\n`);
  }

  // Merge & deduplicate (direct scan is authoritative)
  const seen = new Set();
  const allResults = [];

  for (const r of directResults) {
    const key = `${r.table}:${r.id}:${r.field}`;
    if (!seen.has(key)) {
      seen.add(key);
      allResults.push(r);
    }
  }
  for (const r of changelogResults) {
    const key = `${r.table}:${r.id}:${r.field}`;
    if (!seen.has(key)) {
      seen.add(key);
      allResults.push(r);
    }
  }

  // --- CSV output ---
  console.log("\n" + CSV_HEADER);
  for (const r of allResults) {
    const name = r.foreignerName.replace(/,/g, ";");
    console.log(
      `${r.id},${r.table},${r.field},${r.currentDate},${r.currentUTC},${r.expectedDate},${r.foreignerId},${name}`
    );
  }

  console.log(`\nTotal: ${allResults.length} shifted date(s) found.`);

  // --- Summary by table ---
  const byTable = {};
  for (const r of allResults) {
    byTable[r.table] = (byTable[r.table] || 0) + 1;
  }
  for (const [table, count] of Object.entries(byTable)) {
    console.log(`  ${table}: ${count}`);
  }

  // --- Apply ---
  if (APPLY && allResults.length > 0) {
    console.log(`\nApplying fixes to ${allResults.length} record(s)...`);
    const { fixed, skipped } = await applyFixes(allResults);
    console.log(`  Fixed: ${fixed}, Skipped (already correct): ${skipped}`);
  } else if (!APPLY && allResults.length > 0) {
    console.log(`\nDry run complete. To apply fixes: node scripts/scan-date-shift.mjs --apply`);
  } else {
    console.log("\nNo shifted dates found. Nothing to fix.");
  }

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
