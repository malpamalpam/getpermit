/**
 * Quick fix: restore Klimovich OD_CZLONEK_RODZINY employment base
 * (lost during double --apply of fix-audit-5-profiles.mjs)
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const f = await prisma.fdkForeigner.findFirst({
    where: { nazwisko: { contains: "Klimovich", mode: "insensitive" } },
    include: { employmentBases: true, residenceBases: true },
  });
  console.log(`Klimovich id=${f.id}: ${f.employmentBases.length} empl, ${f.residenceBases.length} res`);

  const hasEmpl = f.employmentBases.some(b => b.typ === "OD_CZLONEK_RODZINY");
  if (hasEmpl) {
    console.log("OD_CZLONEK_RODZINY already exists — nothing to do.");
  } else {
    const base = await prisma.fdkEmploymentBase.create({
      data: {
        foreignerId: f.id,
        typ: "OD_CZLONEK_RODZINY",
        status: "BRAK_DANYCH",
        dataOd: new Date(2023, 10, 16),
        dataDo: new Date(2026, 10, 16),
        firma: null,
        wynagrodzenie: null,
        stanowisko: null,
      },
    });
    await prisma.fdkChangeLog.create({
      data: {
        foreignerId: f.id,
        changedBy: "fix-klimovich-empl",
        field: "employment_base_create",
        oldValue: null,
        newValue: `#${base.id} OD_CZLONEK_RODZINY: przywrócenie po podwójnym --apply`,
      },
    });
    console.log(`Created OD_CZLONEK_RODZINY #${base.id}`);
  }

  // Show final state
  const updated = await prisma.fdkForeigner.findFirst({
    where: { id: f.id },
    include: { employmentBases: true, residenceBases: true },
  });
  console.log(`\nStan końcowy:`);
  console.log(`  Employment (${updated.employmentBases.length}):`);
  for (const b of updated.employmentBases) {
    console.log(`    #${b.id} ${b.typ} ${b.dataOd?.toISOString().slice(0,10)}–${b.dataDo?.toISOString().slice(0,10) ?? "null"} [${b.status}]`);
  }
  console.log(`  Residence (${updated.residenceBases.length}):`);
  for (const b of updated.residenceBases) {
    console.log(`    #${b.id} ${b.typ} ${b.dataOd?.toISOString().slice(0,10)}–${b.dataDo?.toISOString().slice(0,10) ?? "null"} [${b.status}]`);
  }

  await prisma.$disconnect();
}

main().catch(console.error);
