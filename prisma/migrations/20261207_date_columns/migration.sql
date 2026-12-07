-- Migration: Convert document date columns from TIMESTAMP to DATE
-- These columns represent calendar dates (e.g. "valid until 09.01.2027"), not timestamps.
-- Using DATE prevents timezone-related day shifts and enforces date-only semantics.
-- Safe: existing data already has UTC midnight (T00:00:00Z) thanks to dateUTC()/toDate().

-- FdkForeigner: document dates
ALTER TABLE "fdk_foreigners" ALTER COLUMN "data_urodzenia" TYPE DATE USING "data_urodzenia"::date;
ALTER TABLE "fdk_foreigners" ALTER COLUMN "paszport_wazny_od" TYPE DATE USING "paszport_wazny_od"::date;
ALTER TABLE "fdk_foreigners" ALTER COLUMN "paszport_wazny_do" TYPE DATE USING "paszport_wazny_do"::date;
ALTER TABLE "fdk_foreigners" ALTER COLUMN "dokument_podrozy_do" TYPE DATE USING "dokument_podrozy_do"::date;
ALTER TABLE "fdk_foreigners" ALTER COLUMN "decyzja_pobytowa_do" TYPE DATE USING "decyzja_pobytowa_do"::date;
ALTER TABLE "fdk_foreigners" ALTER COLUMN "wiza_do" TYPE DATE USING "wiza_do"::date;
ALTER TABLE "fdk_foreigners" ALTER COLUMN "upo_doreczone" TYPE DATE USING "upo_doreczone"::date;

-- FdkEmploymentBase: document dates (not reminder/system dates)
ALTER TABLE "fdk_employment_bases" ALTER COLUMN "data_od" TYPE DATE USING "data_od"::date;
ALTER TABLE "fdk_employment_bases" ALTER COLUMN "data_do" TYPE DATE USING "data_do"::date;
ALTER TABLE "fdk_employment_bases" ALTER COLUMN "powiadomienie_do" TYPE DATE USING "powiadomienie_do"::date;
ALTER TABLE "fdk_employment_bases" ALTER COLUMN "podjecie_pracy_data" TYPE DATE USING "podjecie_pracy_data"::date;
ALTER TABLE "fdk_employment_bases" ALTER COLUMN "data_startu" TYPE DATE USING "data_startu"::date;
ALTER TABLE "fdk_employment_bases" ALTER COLUMN "data_zlozenia" TYPE DATE USING "data_zlozenia"::date;
ALTER TABLE "fdk_employment_bases" ALTER COLUMN "decyzja_odebrana" TYPE DATE USING "decyzja_odebrana"::date;
ALTER TABLE "fdk_employment_bases" ALTER COLUMN "data_zgloszenia_umowy" TYPE DATE USING "data_zgloszenia_umowy"::date;
ALTER TABLE "fdk_employment_bases" ALTER COLUMN "data_podjecia_pracy" TYPE DATE USING "data_podjecia_pracy"::date;
ALTER TABLE "fdk_employment_bases" ALTER COLUMN "data_niepodjecia_pracy" TYPE DATE USING "data_niepodjecia_pracy"::date;
ALTER TABLE "fdk_employment_bases" ALTER COLUMN "data_zakonczenia_pracy" TYPE DATE USING "data_zakonczenia_pracy"::date;
ALTER TABLE "fdk_employment_bases" ALTER COLUMN "data_podjecia" TYPE DATE USING "data_podjecia"::date;
-- reminder_date stays TIMESTAMP (it's a system-generated reminder, not a document date)

-- FdkStatus: add BLEDNY_ODCZYT value (technical status for bad OCR reads)
ALTER TYPE "FdkStatus" ADD VALUE IF NOT EXISTS 'BLEDNY_ODCZYT';

-- FdkResidenceBasis: add sygnatura column for procedure case numbers
ALTER TABLE "fdk_residence_bases" ADD COLUMN IF NOT EXISTS "sygnatura" TEXT;

-- FdkCompany: company dictionary for employer normalization
CREATE TABLE IF NOT EXISTS "fdk_companies" (
  "id" SERIAL PRIMARY KEY,
  "nazwa" TEXT NOT NULL UNIQUE,
  "adres" TEXT,
  "nip" TEXT,
  "aliasy" JSONB NOT NULL DEFAULT '[]',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- FdkEmploymentBase: add company_id FK
ALTER TABLE "fdk_employment_bases" ADD COLUMN IF NOT EXISTS "company_id" INTEGER REFERENCES "fdk_companies"("id");
CREATE INDEX IF NOT EXISTS "fdk_employment_bases_company_id_idx" ON "fdk_employment_bases"("company_id");

-- FdkAttachment: add content_hash for deduplication
ALTER TABLE "fdk_attachments" ADD COLUMN IF NOT EXISTS "content_hash" TEXT;

-- FdkResidenceBasis: document dates
ALTER TABLE "fdk_residence_bases" ALTER COLUMN "data_od" TYPE DATE USING "data_od"::date;
ALTER TABLE "fdk_residence_bases" ALTER COLUMN "data_do" TYPE DATE USING "data_do"::date;
ALTER TABLE "fdk_residence_bases" ALTER COLUMN "karta_pobytu_wazna_do" TYPE DATE USING "karta_pobytu_wazna_do"::date;
ALTER TABLE "fdk_residence_bases" ALTER COLUMN "data_ostatecznosci" TYPE DATE USING "data_ostatecznosci"::date;
