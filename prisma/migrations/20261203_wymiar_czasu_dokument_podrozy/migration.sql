-- AlterTable: add wymiarCzasu to employment bases
ALTER TABLE "fdk_employment_bases" ADD COLUMN "wymiar_czasu" TEXT;

-- AlterTable: add document fields to foreigners
ALTER TABLE "fdk_foreigners" ADD COLUMN "nr_karty_pobytu" TEXT;
ALTER TABLE "fdk_foreigners" ADD COLUMN "nr_dokumentu_podrozy" TEXT;
ALTER TABLE "fdk_foreigners" ADD COLUMN "dokument_podrozy_do" TIMESTAMP(3);
