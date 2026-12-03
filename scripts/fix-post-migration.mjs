import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();

async function main() {
  // 1. Kazmina: wymiarCzasu
  await db.fdkEmploymentBase.update({ where: { id: 1408 }, data: { wymiarCzasu: "100 godzin miesięcznie" } });
  console.log("Kazmina #1408: wymiarCzasu OK");

  // 2. Lipatova: wymiarCzasu
  await db.fdkEmploymentBase.update({ where: { id: 1542 }, data: { wymiarCzasu: "50 godzin miesięcznie" } });
  console.log("Lipatova #1542: wymiarCzasu OK");

  // 3. Dzboeva: nrKartyPobytu, nrDokumentuPodrozy, dokumentPodrozyDo
  await db.fdkForeigner.update({
    where: { id: 321 },
    data: {
      nrKartyPobytu: "RR3962275",
      nrDokumentuPodrozy: "GK2013880",
      dokumentPodrozyDo: new Date("2025-11-23"),
    },
  });
  console.log("Dzboeva #321: nrKartyPobytu, nrDokumentuPodrozy, dokumentPodrozyDo OK");

  await db.$disconnect();
}

main().catch(console.error);
