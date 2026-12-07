"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { type FdkResult, deactivatePreviousResidencePermits, computeStatus } from "@/lib/fdk-queries";

// =============================================================================
// EU/EEA CITIZENSHIP CHECK
// =============================================================================

const EU_COUNTRIES = new Set([
  "austria", "belgia", "bułgaria", "bulgaria", "chorwacja", "cypr", "czechy",
  "dania", "estonia", "finlandia", "francja", "grecja", "hiszpania",
  "holandia", "niderlandy", "irlandia", "litwa", "łotwa", "lotwa", "luksemburg",
  "malta", "niemcy", "polska", "portugalia", "rumunia", "słowacja", "slowacja",
  "słowenia", "slowenia", "szwecja", "węgry", "wegry", "włochy", "wlochy",
  "islandia", "liechtenstein", "norwegia", "szwajcaria",
  "belgium", "croatia", "cyprus", "czech republic", "czechia",
  "denmark", "finland", "france", "germany", "greece", "hungary",
  "ireland", "italy", "latvia", "lithuania", "luxembourg",
  "netherlands", "holland", "poland", "portugal", "romania", "slovakia",
  "slovenia", "spain", "sweden", "iceland", "norway", "switzerland",
]);

function isEuCitizen(obywatelstwo: string | null): boolean {
  if (!obywatelstwo) return false;
  return EU_COUNTRIES.has(obywatelstwo.toLowerCase().trim());
}

/**
 * Auto-create DOSTEP_UE base if foreigner is EU/EEA citizen and doesn't have one yet.
 */
async function ensureDostepUe(foreignerId: number, obywatelstwo: string | null, changedBy: string) {
  if (!isEuCitizen(obywatelstwo)) return;
  const existing = await db.fdkEmploymentBase.findFirst({
    where: { foreignerId, typ: "DOSTEP_UE" },
  });
  if (existing) return;
  await db.fdkEmploymentBase.create({
    data: { foreignerId, typ: "DOSTEP_UE", status: "AKTYWNE" },
  });
  await db.fdkChangeLog.create({
    data: {
      foreignerId,
      changedBy,
      field: "employment_base_create",
      oldValue: null,
      newValue: `Auto DOSTEP_UE — obywatel ${obywatelstwo} (UE/EOG). Otwarty dostęp do rynku pracy.`,
    },
  });
}

// =============================================================================
// SCHEMAS
// =============================================================================

const foreignerSchema = z.object({
  nazwisko: z.string().trim().min(1).max(255),
  imie: z.string().trim().max(255).optional().or(z.literal("")),
  dataUrodzenia: z.string().optional().or(z.literal("")),
  miejsceUrodzenia: z.string().trim().max(255).optional().or(z.literal("")),
  obywatelstwo: z.string().trim().max(100).optional().or(z.literal("")),
  plec: z.string().trim().max(20).optional().or(z.literal("")),
  pesel: z.string().trim().max(11).optional().or(z.literal("")),
  nrPaszportu: z.string().trim().max(50).optional().or(z.literal("")),
  paszportWaznyOd: z.string().optional().or(z.literal("")),
  paszportWaznyDo: z.string().optional().or(z.literal("")),
  nrKartyPobytu: z.string().trim().max(20).optional().or(z.literal("")),
  nrDokumentuPodrozy: z.string().trim().max(20).optional().or(z.literal("")),
  dokumentPodrozyDo: z.string().optional().or(z.literal("")),
  adresPl: z.string().trim().optional().or(z.literal("")),
  telefon: z.string().trim().max(50).optional().or(z.literal("")),
  email: z.string().trim().max(255).optional().or(z.literal("")),
  nrKonta: z.string().trim().max(50).optional().or(z.literal("")),
  uwagi: z.string().trim().optional().or(z.literal("")),
  jezykPreferowany: z.string().trim().max(5).optional().or(z.literal("")),
  decyzjaPobytowaDo: z.string().optional().or(z.literal("")),
  typDokumentuPobytowego: z.string().trim().max(255).optional().or(z.literal("")),
  wizaDo: z.string().optional().or(z.literal("")),
  upoDoreczone: z.string().optional().or(z.literal("")),
  upoUwagi: z.string().trim().optional().or(z.literal("")),
  ochronaCzasowaUkr: z.string().optional().or(z.literal("")),
});

const optStr = z.string().optional().or(z.literal(""));
const optDate = z.string().optional().or(z.literal(""));

const employmentBaseSchema = z.object({
  foreignerId: z.number().int(),
  typ: z.enum([
    // Legacy (backward compat)
    "ZEZWOLENIE", "KARTA_POBYTU", "BLUE_CARD", "ZGLOSZENIE_UA",
    "DOSTEP_UE", "DOSTEP_STUDENT", "DOSTEP_POBYT_STALY", "DOSTEP_REZYDENT_UE",
    "DOSTEP_KARTA_POLAKA", "DOSTEP_OCHRONA_MIEDZ", "DOSTEP_DYPLOM_PL",
    // New types
    "ZEZWOLENIE_A", "ZEZWOLENIE_A_KONT",
    "OSWIADCZENIE",
    "POWIADOMIENIE_UA",
    "TRC_FDK", "TRC_HUMANITARNE", "TRC_POBYT_Z_CUDZ", "TRC_MALZONEK_PL",
    "TRC_STUDIA", "TRC_ABSOLWENT", "TRC_DZIALALNOSC", "TRC_BLUE_CARD",
    "OD_UE", "OD_STUDENT", "OD_POBYT_STALY", "OD_REZYDENT_UE",
    "OD_KARTA_POLAKA", "OD_OCHRONA_UZUP", "OD_UCHODZCA", "OD_WIZA_HUMAN",
    "OD_ABSOLWENT", "OD_UK_WYSTAPIENIE",
    "ODWOLANIE",
  ]),
  status: z.enum(["AKTYWNE", "NIEAKTYWNE", "WYGASLE", "UCHYLONE", "UMORZONE", "W_TRAKCIE", "BRAK_DANYCH"]),
  // Wspólne
  rodzajUmowy: optStr,
  dataOd: optDate,
  dataDo: optDate,
  // Zezwolenie
  firma: optStr,
  nrDecyzji: optStr,
  wezwanieBraki: optStr,
  powiadomienieDo: optDate,
  uchylenie: optStr,
  startInfo: optStr,
  przedluzenie: z.boolean().optional().default(false),
  przewidywanaDataPodjecia: z.boolean().optional().default(false),
  przewidywanaDataKomentarz: optStr,
  // Oświadczenie
  nrOswiadczenia: optStr,
  podjeciePracy: optStr,
  podjeciePracyStatus: optStr, // PODJAL / NIE_PODJAL / ""
  podjeciePracyData: optDate,
  dataStartu: optDate,
  // Karta pobytu
  urzad: optStr,
  rodzajSprawy: optStr,
  dataZlozenia: optDate,
  sposobWysylki: optStr,
  sygnatura: optStr,
  brakujaceDokumenty: optStr,
  uwagiKp: optStr,
  // Przedmiot dzieła
  przedmiotDziela: optStr,
  // Blue Card
  decyzjaOdebrana: optDate,
  stanowisko: optStr,
  // Zgłoszenie UA
  dataPodjecia: optDate,
  uwagiUa: optStr,
  // Wynagrodzenie
  wynagrodzenie: optStr,
  wymiarCzasu: optStr,
  // Daty zgłoszeniowe
  dataZgloszeniaUmowy: optDate,
  dataPodjPracy: optDate,
  dataNiepodjPracy: optDate,
  dataZakPracy: optDate,
  // Ogólne
  uwagi: optStr,
});

// =============================================================================
// HELPERS
// =============================================================================

/**
 * Parse date string to Date at UTC midnight.
 * Fixes timezone shift: "2024-01-09" must stay 2024-01-09 regardless of local timezone.
 */
function toDate(v: string | undefined | null): Date | null {
  if (!v || v.trim() === "") return null;
  // Append T00:00:00Z to force UTC interpretation for date-only strings
  const input = /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() + "T00:00:00Z" : v;
  const d = new Date(input);
  return isNaN(d.getTime()) ? null : d;
}


function revalidateFdk(id?: number) {
  revalidatePath("/admin/fdk");
  if (id) revalidatePath(`/admin/fdk/${id}`);
}

function buildEmploymentBaseData(d: z.infer<typeof employmentBaseSchema>) {
  // Recompute status from dates — only preserve manually-set statuses (UCHYLONE, UMORZONE)
  const manualStatuses = ["UCHYLONE", "UMORZONE"];
  const resolvedStatus = manualStatuses.includes(d.status)
    ? d.status
    : computeStatus({
        status: d.status,
        dataOd: toDate(d.dataOd),
        dataDo: toDate(d.dataDo),
        dataZakPracy: toDate(d.dataZakPracy),
      });

  return {
    foreignerId: d.foreignerId,
    typ: d.typ,
    status: resolvedStatus as typeof d.status,
    // Wspólne
    rodzajUmowy: d.rodzajUmowy || null,
    dataOd: toDate(d.dataOd),
    dataDo: toDate(d.dataDo),
    // Zezwolenie
    firma: d.firma || null,
    nrDecyzji: d.nrDecyzji || null,
    wezwanieBraki: d.wezwanieBraki || null,
    powiadomienieDo: toDate(d.powiadomienieDo),
    uchylenie: d.uchylenie || null,
    startInfo: d.startInfo || null,
    przedluzenie: d.przedluzenie ?? false,
    przewidywanaDataPodjecia: d.przewidywanaDataPodjecia ?? false,
    przewidywanaDataKomentarz: d.przewidywanaDataKomentarz || null,
    // Oświadczenie
    nrOswiadczenia: d.nrOswiadczenia || null,
    podjeciePracy: d.podjeciePracy || null,
    podjeciePracyStatus: d.podjeciePracyStatus || null,
    podjeciePracyData: toDate(d.podjeciePracyData),
    dataStartu: toDate(d.dataStartu),
    // Karta pobytu
    urzad: d.urzad || null,
    rodzajSprawy: d.rodzajSprawy || null,
    dataZlozenia: toDate(d.dataZlozenia),
    sposobWysylki: d.sposobWysylki || null,
    sygnatura: d.sygnatura || null,
    brakujaceDokumenty: d.brakujaceDokumenty || null,
    uwagiKp: d.uwagiKp || null,
    // Przedmiot dzieła
    // przedmiotDziela: usunięte z zapisu (pkt 3 reguł legalizacji)
    // Blue Card
    decyzjaOdebrana: toDate(d.decyzjaOdebrana),
    stanowisko: d.stanowisko || null,
    // Zgłoszenie UA
    dataPodjecia: toDate(d.dataPodjecia),
    uwagiUa: d.uwagiUa || null,
    // Wynagrodzenie
    wynagrodzenie: d.wynagrodzenie || null,
    wymiarCzasu: d.wymiarCzasu || null,
    // Daty zgłoszeniowe
    dataZgloszeniaUmowy: toDate(d.dataZgloszeniaUmowy),
    dataPodjPracy: toDate(d.dataPodjPracy),
    dataNiepodjPracy: toDate(d.dataNiepodjPracy),
    dataZakPracy: toDate(d.dataZakPracy),
    // Ogólne
    uwagi: d.uwagi || null,
  };
}

function fmtValue(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

/**
 * Log field changes for audit trail.
 */
async function logChanges(
  foreignerId: number,
  changedBy: string,
  oldData: Record<string, unknown>,
  newData: Record<string, unknown>
) {
  const logs: { foreignerId: number; changedBy: string; field: string; oldValue: string | null; newValue: string | null }[] = [];

  for (const key of Object.keys(newData)) {
    const oldVal = fmtValue(oldData[key]);
    const newVal = fmtValue(newData[key]);
    if (oldVal !== newVal) {
      logs.push({
        foreignerId,
        changedBy,
        field: key,
        oldValue: oldVal,
        newValue: newVal,
      });
    }
  }

  if (logs.length > 0) {
    await db.fdkChangeLog.createMany({ data: logs });
  }
}

/** Log a single action (create, delete) to the change log. */
async function logAction(foreignerId: number, changedBy: string, field: string, description: string) {
  await db.fdkChangeLog.create({
    data: { foreignerId, changedBy, field, oldValue: null, newValue: description },
  });
}

// =============================================================================
// FOREIGNERS CRUD
// =============================================================================

export async function createForeignerAction(
  input: z.infer<typeof foreignerSchema>
): Promise<FdkResult & { id?: number }> {
  await requireAdmin();
  const parsed = foreignerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };

  const d = parsed.data;

  // Dedup check: prevent creating duplicate profiles
  // Match by: (nazwisko + imie after normalization) OR (nrPaszportu) OR (pesel)
  const dupeConditions: Record<string, unknown>[] = [];
  if (d.nazwisko && d.imie) {
    dupeConditions.push({
      nazwisko: { equals: d.nazwisko, mode: "insensitive" },
      imie: { equals: d.imie, mode: "insensitive" },
    });
  }
  if (d.nrPaszportu) {
    dupeConditions.push({ nrPaszportu: d.nrPaszportu });
  }
  if (d.pesel) {
    dupeConditions.push({ pesel: d.pesel });
  }
  if (dupeConditions.length > 0) {
    const existing = await db.fdkForeigner.findFirst({
      where: { OR: dupeConditions as never },
      select: { id: true, imie: true, nazwisko: true, hidden: true },
    });
    if (existing) {
      return {
        ok: false,
        error: `Profil ${existing.imie ?? ""} ${existing.nazwisko} (#${existing.id}) już istnieje${existing.hidden ? " (ukryty)" : ""}. Użyj istniejącego profilu zamiast tworzyć nowy.`,
      };
    }
  }

  const foreigner = await db.fdkForeigner.create({
    data: {
      nazwisko: d.nazwisko,
      imie: d.imie || null,
      dataUrodzenia: toDate(d.dataUrodzenia),
      miejsceUrodzenia: d.miejsceUrodzenia || null,
      obywatelstwo: d.obywatelstwo || null,
      plec: d.plec || null,
      pesel: d.pesel || null,
      nrPaszportu: d.nrPaszportu || null,
      paszportWaznyOd: toDate(d.paszportWaznyOd),
      paszportWaznyDo: toDate(d.paszportWaznyDo),
      adresPl: d.adresPl || null,
      telefon: d.telefon || null,
      email: d.email || null,
      nrKonta: d.nrKonta || null,
      uwagi: d.uwagi || null,
      jezykPreferowany: d.jezykPreferowany || null,
      decyzjaPobytowaDo: toDate(d.decyzjaPobytowaDo),
      typDokumentuPobytowego: d.typDokumentuPobytowego || null,
    },
  });

  revalidateFdk();
  return { ok: true, id: foreigner.id };
}

export async function updateForeignerAction(
  id: number,
  input: z.infer<typeof foreignerSchema>
): Promise<FdkResult> {
  const user = await requireAdmin();
  const parsed = foreignerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };

  // Fetch old data for audit log
  const oldForeigner = await db.fdkForeigner.findUnique({ where: { id } });
  if (!oldForeigner) return { ok: false, error: "not_found" };

  const d = parsed.data;
  // Title-case names from MRZ/card (ALL CAPS → Title Case)
  // Preserves name prefixes: El, Al, Mc, Mac, O', De, Van, Von, Ben, Bin, Abu
  const NAME_PREFIXES = new Set(["el", "al", "mc", "mac", "de", "van", "von", "da", "di", "la", "le", "ben", "bin", "abu"]);
  const titleCase = (s: string | null | undefined) => {
    if (!s) return s;
    const alpha = s.replace(/[^a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, "");
    if (alpha.length >= 2 && alpha === alpha.toUpperCase()) {
      return s.replace(/\b\w+/g, (w, offset) => {
        const lower = w.toLowerCase();
        // Mc/Mac + next word: McShane, McDonald
        if (lower === "mc" || lower === "mac") return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
        // O' prefix: handled naturally by word boundary
        // Known lowercase prefixes (only when NOT first word)
        if (offset > 0 && NAME_PREFIXES.has(lower)) return lower;
        // First word or non-prefix: Title Case
        return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      });
    }
    return s;
  };
  const newData = {
    nazwisko: titleCase(d.nazwisko) ?? d.nazwisko,
    imie: titleCase(d.imie) || null,
    dataUrodzenia: toDate(d.dataUrodzenia),
    miejsceUrodzenia: d.miejsceUrodzenia || null,
    obywatelstwo: d.obywatelstwo || null,
    plec: d.plec || null,
    pesel: d.pesel || null,
    nrPaszportu: d.nrPaszportu || null,
    paszportWaznyOd: toDate(d.paszportWaznyOd),
    paszportWaznyDo: toDate(d.paszportWaznyDo),
    nrKartyPobytu: d.nrKartyPobytu || null,
    nrDokumentuPodrozy: d.nrDokumentuPodrozy || null,
    dokumentPodrozyDo: toDate(d.dokumentPodrozyDo),
    adresPl: d.adresPl || null,
    telefon: d.telefon || null,
    email: d.email || null,
    nrKonta: d.nrKonta || null,
    uwagi: d.uwagi || null,
    jezykPreferowany: d.jezykPreferowany || null,
    decyzjaPobytowaDo: toDate(d.decyzjaPobytowaDo),
    typDokumentuPobytowego: d.typDokumentuPobytowego || null,
    wizaDo: toDate(d.wizaDo),
    upoDoreczone: toDate(d.upoDoreczone),
    upoUwagi: d.upoUwagi || null,
    ochronaCzasowaUkr: d.ochronaCzasowaUkr === "true",
  };

  await db.fdkForeigner.update({ where: { id }, data: newData });

  // Audit log
  await logChanges(
    id,
    user.email,
    oldForeigner as unknown as Record<string, unknown>,
    newData as unknown as Record<string, unknown>
  );

  // Auto-add DOSTEP_UE if EU citizenship set/changed
  if (newData.obywatelstwo && newData.obywatelstwo !== oldForeigner.obywatelstwo) {
    await ensureDostepUe(id, newData.obywatelstwo, user.email);
  }

  revalidateFdk(id);
  return { ok: true };
}

export async function deleteForeignerAction(id: number): Promise<FdkResult> {
  const user = await requireAdmin();
  await logAction(id, user.email, "foreigner_delete", "Usunięto profil cudzoziemca");
  await db.fdkForeigner.delete({ where: { id } });
  revalidateFdk();
  return { ok: true };
}

// =============================================================================
// REMINDER HELPERS
// =============================================================================

/**
 * Manage the "55-day work start" reminder for zezwolenie na pracę.
 * If `przewidywanaDataPodjecia` is false and `dataDo` exists → create reminder.
 * If `przewidywanaDataPodjecia` is true → remove any existing reminder.
 */
async function manageWpReminder(
  baseId: number,
  foreignerId: number,
  typ: string,
  dataDo: Date | null,
  przewidywanaDataPodjecia: boolean,
  komentarz: string | null,
  existingCalendarEventId: number | null,
  createdById: string
) {
  if (typ !== "ZEZWOLENIE") return;

  // Remove existing reminder if any
  if (existingCalendarEventId) {
    try {
      await db.calendarEvent.delete({ where: { id: existingCalendarEventId } });
    } catch { /* already deleted */ }
    await db.fdkEmploymentBase.update({
      where: { id: baseId },
      data: { reminderCalendarEventId: null, reminderDate: null },
    });
  }

  // Create new reminder if tick is NOT checked and dataDo exists
  if (!przewidywanaDataPodjecia && dataDo) {
    const reminderDate = new Date(dataDo);
    reminderDate.setDate(reminderDate.getDate() + 55);

    // Fetch foreigner name for the calendar entry
    const foreigner = await db.fdkForeigner.findUnique({
      where: { id: foreignerId },
      select: { imie: true, nazwisko: true },
    });
    const foreignerName = foreigner
      ? `${foreigner.imie ?? ""} ${foreigner.nazwisko}`.trim()
      : `Cudzoziemiec #${foreignerId}`;

    const event = await db.calendarEvent.create({
      data: {
        type: "OTHER",
        title: `Podjęcie pracy — ${foreignerName}`,
        description: `Przypomnienie: 55. dzień od daty ważności zezwolenia na pracę.\nLink: /admin/fdk/${foreignerId}?tab=bases&baseId=${baseId}${komentarz ? `\n\nKomentarz: ${komentarz}` : ""}`,
        eventDate: reminderDate,
        foreignerId,
        foreignerName,
        createdById,
        notes: komentarz,
      },
    });

    await db.fdkEmploymentBase.update({
      where: { id: baseId },
      data: { reminderCalendarEventId: event.id, reminderDate },
    });

    revalidatePath("/admin/kalendarz");
  }
}

/**
 * Manage calendar events for oświadczenie o powierzeniu pracy.
 * Creates reminders based on:
 * - podjeciePracyStatus (PODJAL → calendar entry, NIE_PODJAL → entry 14 days after dataDo)
 * - dataStartu → 2 entries: -1 day "Zgłoszenie umowy", +7 days "Notyfikacja podjęcia pracy"
 */
async function manageOswReminders(
  baseId: number,
  foreignerId: number,
  typ: string,
  dataDo: Date | null,
  podjeciePracyStatus: string | null,
  podjeciePracyData: Date | null,
  dataStartu: Date | null,
  existingEventIds: string | null,
  createdById: string
) {
  if (typ !== "OSWIADCZENIE" && typ !== "ZEZWOLENIE") return;

  // Remove existing calendar events
  if (existingEventIds) {
    const ids = existingEventIds.split(",").map(Number).filter(Boolean);
    for (const eid of ids) {
      try { await db.calendarEvent.delete({ where: { id: eid } }); } catch { /* ok */ }
    }
    await db.fdkEmploymentBase.update({
      where: { id: baseId },
      data: { oswCalendarEventIds: null },
    });
  }

  const foreigner = await db.fdkForeigner.findUnique({
    where: { id: foreignerId },
    select: { imie: true, nazwisko: true },
  });
  const fName = foreigner ? `${foreigner.imie ?? ""} ${foreigner.nazwisko}`.trim() : `#${foreignerId}`;
  const newIds: number[] = [];

  // Podjęcie pracy
  if (podjeciePracyStatus === "PODJAL" && podjeciePracyData) {
    const ev = await db.calendarEvent.create({
      data: {
        type: "OTHER",
        title: `Podjęcie pracy — ${fName}`,
        description: `Oświadczenie: podjęcie pracy.\nLink: /admin/fdk/${foreignerId}?tab=bases&baseId=${baseId}`,
        eventDate: podjeciePracyData,
        foreignerId,
        foreignerName: fName,
        createdById,
      },
    });
    newIds.push(ev.id);
  }

  // Niepodjęcie pracy — 14 dni od daty ważności
  if (podjeciePracyStatus === "NIE_PODJAL" && dataDo) {
    const d14 = new Date(dataDo);
    d14.setDate(d14.getDate() + 14);
    const ev = await db.calendarEvent.create({
      data: {
        type: "OTHER",
        title: `Niepodjęcie pracy (14 dni) — ${fName}`,
        description: `Oświadczenie: termin na zgłoszenie niepodjęcia pracy.\nLink: /admin/fdk/${foreignerId}?tab=bases&baseId=${baseId}`,
        eventDate: d14,
        foreignerId,
        foreignerName: fName,
        createdById,
      },
    });
    newIds.push(ev.id);
  }

  // Data startu → 2 powiadomienia (for both OSWIADCZENIE and ZEZWOLENIE)
  if (dataStartu) {
    const dayBefore = new Date(dataStartu);
    dayBefore.setDate(dayBefore.getDate() - 1);
    const ev1 = await db.calendarEvent.create({
      data: {
        type: "CONTRACT_REMINDER",
        title: `Zgłoszenie umowy — ${fName}`,
        description: `1 dzień przed datą startu pracy.\nLink: /admin/fdk/${foreignerId}?tab=bases&baseId=${baseId}`,
        eventDate: dayBefore,
        foreignerId,
        foreignerName: fName,
        createdById,
      },
    });
    newIds.push(ev1.id);

    const day7 = new Date(dataStartu);
    day7.setDate(day7.getDate() + 7);
    const ev2 = await db.calendarEvent.create({
      data: {
        type: "WORK_NOTIFICATION",
        title: `Notyfikacja podjęcia pracy — ${fName}`,
        description: `7. dzień od daty startu pracy.\nLink: /admin/fdk/${foreignerId}?tab=bases&baseId=${baseId}`,
        eventDate: day7,
        foreignerId,
        foreignerName: fName,
        createdById,
      },
    });
    newIds.push(ev2.id);
  }

  if (newIds.length > 0) {
    await db.fdkEmploymentBase.update({
      where: { id: baseId },
      data: { oswCalendarEventIds: newIds.join(",") },
    });
    revalidatePath("/admin/kalendarz");
  }
}

// =============================================================================
// EMPLOYMENT BASES CRUD
// =============================================================================

export async function createEmploymentBaseAction(
  input: z.infer<typeof employmentBaseSchema>
): Promise<FdkResult> {
  const user = await requireAdmin();
  const parsed = employmentBaseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };

  const d = parsed.data;
  const created = await db.fdkEmploymentBase.create({
    data: buildEmploymentBaseData(d),
  });

  // Manage WP reminder (55-day work start)
  await manageWpReminder(
    created.id,
    d.foreignerId,
    d.typ,
    toDate(d.dataDo),
    d.przewidywanaDataPodjecia ?? false,
    d.przewidywanaDataKomentarz || null,
    null,
    user.id
  );

  // Manage OŚW reminders
  await manageOswReminders(
    created.id,
    d.foreignerId,
    d.typ,
    toDate(d.dataDo),
    d.podjeciePracyStatus || null,
    toDate(d.podjeciePracyData),
    toDate(d.dataStartu),
    null,
    user.id
  );

  await logAction(d.foreignerId, user.email, "employment_base_create", `Dodano podstawę zatrudnienia: ${d.typ} (${d.dataOd || "?"} – ${d.dataDo || "?"})`);

  // Deactivate other active residence permits if this is a KARTA_POBYTU or BLUE_CARD
  if (d.typ === "KARTA_POBYTU" || d.typ === "BLUE_CARD") {
    await deactivatePreviousResidencePermits(d.foreignerId, created.id, user.email);
  }

  revalidateFdk(d.foreignerId);
  return { ok: true };
}

export async function updateEmploymentBaseAction(
  id: number,
  input: z.infer<typeof employmentBaseSchema>
): Promise<FdkResult> {
  try {
  const user = await requireAdmin();
  const parsed = employmentBaseSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation: " + parsed.error.message };

  const old = await db.fdkEmploymentBase.findUnique({ where: { id } });
  if (!old) return { ok: false, error: "not_found" };

  const d = parsed.data;
  const { foreignerId: _fid, ...dataWithoutForeignerId } = buildEmploymentBaseData(d);
  const newData = dataWithoutForeignerId;

  await db.fdkEmploymentBase.update({ where: { id }, data: newData });

  // Audit log — compare all fields with prefix
  const oldPrefixed: Record<string, unknown> = {};
  const newPrefixed: Record<string, unknown> = {};
  for (const key of Object.keys(newData)) {
    oldPrefixed[`base_${id}_${key}`] = (old as Record<string, unknown>)[key];
    newPrefixed[`base_${id}_${key}`] = (newData as Record<string, unknown>)[key];
  }
  await logChanges(d.foreignerId, user.email, oldPrefixed, newPrefixed);

  // Manage WP reminder (55-day work start)
  await manageWpReminder(
    id,
    d.foreignerId,
    d.typ,
    toDate(d.dataDo),
    d.przewidywanaDataPodjecia ?? false,
    d.przewidywanaDataKomentarz || null,
    old.reminderCalendarEventId,
    user.id
  );

  // Manage OŚW reminders
  await manageOswReminders(
    id,
    d.foreignerId,
    d.typ,
    toDate(d.dataDo),
    d.podjeciePracyStatus || null,
    toDate(d.podjeciePracyData),
    toDate(d.dataStartu),
    old.oswCalendarEventIds,
    user.id
  );

  // Recalculate decyzjaPobytowaDo when type or dates change
  if (
    d.typ === "KARTA_POBYTU" || d.typ === "BLUE_CARD" ||
    old.typ === "KARTA_POBYTU" || old.typ === "BLUE_CARD"
  ) {
    const remainingResidence = await db.fdkEmploymentBase.findFirst({
      where: {
        foreignerId: d.foreignerId,
        typ: { in: ["KARTA_POBYTU", "BLUE_CARD"] },
        dataDo: { not: null },
      },
      orderBy: { dataDo: "desc" },
    });
    await db.fdkForeigner.update({
      where: { id: d.foreignerId },
      data: { decyzjaPobytowaDo: remainingResidence?.dataDo ?? null },
    });
  }

  revalidateFdk(d.foreignerId);
  return { ok: true };
  } catch (err) {
    console.error("[fdk] updateEmploymentBaseAction error:", err);
    // Sanitize: never expose raw Prisma/DB errors to the user
    const rawMsg = err instanceof Error ? err.message : String(err);
    let userMsg = "Blad zapisu. Sprobuj ponownie.";
    if (rawMsg.includes("invalid input value for enum")) {
      userMsg = "Blad bazy danych: nieznana wartosc statusu. Wymagana migracja bazy (prisma migrate deploy).";
    }
    console.error("[fdk] Raw error for debugging:", rawMsg);
    return { ok: false, error: userMsg };
  }
}

export async function deleteEmploymentBaseAction(id: number): Promise<FdkResult> {
  const user = await requireAdmin();
  const base = await db.fdkEmploymentBase.findUnique({ where: { id } });
  if (!base) return { ok: false, error: "not_found" };
  await logAction(base.foreignerId, user.email, "employment_base_delete", `Usunięto podstawę zatrudnienia: ${base.typ}`);
  await db.fdkEmploymentBase.delete({ where: { id } });

  // Recalculate decyzjaPobytowaDo after deletion
  if (base.typ === "KARTA_POBYTU" || base.typ === "BLUE_CARD") {
    const remainingResidence = await db.fdkEmploymentBase.findFirst({
      where: {
        foreignerId: base.foreignerId,
        typ: { in: ["KARTA_POBYTU", "BLUE_CARD"] },
        dataDo: { not: null },
      },
      orderBy: { dataDo: "desc" },
    });
    await db.fdkForeigner.update({
      where: { id: base.foreignerId },
      data: { decyzjaPobytowaDo: remainingResidence?.dataDo ?? null },
    });
  }

  revalidateFdk(base.foreignerId);
  return { ok: true };
}

export async function updateEmploymentBaseNoteAction(id: number, note: string): Promise<FdkResult> {
  await requireAdmin();
  const base = await db.fdkEmploymentBase.findUnique({ where: { id } });
  if (!base) return { ok: false, error: "not_found" };
  await db.fdkEmploymentBase.update({ where: { id }, data: { uwagi: note || null } });
  return { ok: true };
}

// =============================================================================
// HR — WYŚLIJ DANE DO PRZYGOTOWANIA UMOWY (Z PODGLĄDEM)
// =============================================================================

/**
 * Build the HR email content for preview before sending.
 */
export async function getHrEmailPreviewAction(foreignerId: number): Promise<
  { ok: true; subject: string; html: string; to: string } | { ok: false; error: string }
> {
  await requireAdmin();

  const foreigner = await db.fdkForeigner.findUnique({
    where: { id: foreignerId },
    include: { hrContracts: { orderBy: { rok: "desc" } } },
  });
  if (!foreigner) return { ok: false, error: "not_found" };
  if (foreigner.hrContracts.length === 0) return { ok: false, error: "no_contracts" };

  const c = foreigner.hrContracts[0];
  const fmt = (d: Date | null) => {
    if (!d) return "—";
    return `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}`;
  };

  const html = `
    <h2>Dane do przygotowania umowy — ${foreigner.imie ?? ""} ${foreigner.nazwisko}</h2>
    <table style="border-collapse:collapse;font-family:sans-serif;font-size:14px;">
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Imię i nazwisko</td><td style="padding:4px 0;font-weight:600;">${foreigner.imie ?? ""} ${foreigner.nazwisko}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">PESEL</td><td style="padding:4px 0;">${foreigner.pesel ?? "—"}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Nr paszportu</td><td style="padding:4px 0;">${foreigner.nrPaszportu ?? "—"}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Adres</td><td style="padding:4px 0;">${foreigner.adresPl ?? "—"}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Telefon</td><td style="padding:4px 0;">${foreigner.telefon ?? "—"}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Email</td><td style="padding:4px 0;">${foreigner.email ?? "—"}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Nr konta</td><td style="padding:4px 0;">${foreigner.nrKonta ?? "—"}</td></tr>
      <tr><td colspan="2" style="padding:12px 0 4px;border-top:1px solid #eee;font-weight:700;">Kontrakt ${c.rok}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Okres</td><td style="padding:4px 0;">${fmt(c.dataOd)} – ${fmt(c.dataDo)}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Rodzaj umowy</td><td style="padding:4px 0;">${c.rodzajUmowy ?? "—"}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">KUP</td><td style="padding:4px 0;">${c.kup ? `${Number(c.kup) * 100}%` : "—"}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Kwota brutto min.</td><td style="padding:4px 0;">${c.kwotaBruttoMin ? `${Number(c.kwotaBruttoMin).toLocaleString("pl-PL")} PLN` : "—"}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Kwota całościowa</td><td style="padding:4px 0;">${c.kwotaCalosciowa ? `${Number(c.kwotaCalosciowa).toLocaleString("pl-PL")} PLN` : "—"}</td></tr>
      <tr><td style="padding:4px 12px 4px 0;color:#666;">Stanowisko</td><td style="padding:4px 0;">${c.stanowisko ?? "—"}</td></tr>
    </table>
    <p style="margin-top:16px;font-size:12px;color:#999;">Wysłano z panelu getpermit.pl — Sprawy FDK</p>
  `;

  const subject = `Przygotuj umowę — ${foreigner.imie ?? ""} ${foreigner.nazwisko} (${c.rodzajUmowy ?? "umowa"} ${c.rok})`;

  return { ok: true, subject, html, to: "g.stepien@firmadlakazdego.pl" };
}

/**
 * Send the HR email with optional custom notes appended.
 */
export async function sendHrContractEmailAction(
  foreignerId: number,
  customNotes?: string
): Promise<FdkResult> {
  await requireAdmin();

  const preview = await getHrEmailPreviewAction(foreignerId);
  if (!preview.ok) return preview;

  const { Resend } = await import("resend");
  const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
  if (!resend) return { ok: false, error: "email_not_configured" };

  let html = preview.html;
  if (customNotes && customNotes.trim()) {
    html += `<div style="margin-top:16px;padding:12px;background:#f9f9f9;border:1px solid #eee;border-radius:4px;font-size:14px;"><strong>Uwagi dodatkowe:</strong><br/>${customNotes.replace(/\n/g, "<br/>")}</div>`;
  }

  const from = process.env.CONTACT_EMAIL_FROM ?? "noreply@getpermit.pl";
  const { error } = await resend.emails.send({
    from,
    to: preview.to,
    subject: preview.subject,
    html,
  });

  if (error) {
    console.error("[fdk] Email send error:", error);
    return { ok: false, error: "send_failed" };
  }

  return { ok: true };
}

// =============================================================================
// RESIDENCE BASIS EDIT / DELETE
// =============================================================================

export async function editResidenceBasisAction(
  foreignerId: number,
  input: { basisType: string; date: string; note?: string }
): Promise<FdkResult> {
  const user = await requireAdmin();
  const foreigner = await db.fdkForeigner.findUnique({ where: { id: foreignerId } });
  if (!foreigner) return { ok: false, error: "not_found" };

  const dateValue = input.date ? new Date(input.date) : null;
  const updateData: Record<string, unknown> = {};

  switch (input.basisType) {
    case "karta":
      updateData.decyzjaPobytowaDo = dateValue;
      break;
    case "wiza":
      updateData.wizaDo = dateValue;
      break;
    case "upo":
      updateData.upoDoreczone = dateValue;
      if (input.note !== undefined) updateData.upoUwagi = input.note || null;
      break;
  }

  if (Object.keys(updateData).length > 0) {
    await db.fdkForeigner.update({ where: { id: foreignerId }, data: updateData });
    await db.fdkChangeLog.create({
      data: {
        foreignerId,
        changedBy: user.email ?? "admin",
        field: "residence_basis",
        oldValue: null,
        newValue: `Edytowano podstawę pobytową: ${input.basisType} → ${input.date}${input.note ? ` (${input.note})` : ""}`,
      },
    });
  }

  revalidateFdk(foreignerId);
  return { ok: true };
}

export async function deleteResidenceBasisAction(
  foreignerId: number,
  basisType: string
): Promise<FdkResult> {
  const user = await requireAdmin();
  const foreigner = await db.fdkForeigner.findUnique({ where: { id: foreignerId } });
  if (!foreigner) return { ok: false, error: "not_found" };

  const updateData: Record<string, unknown> = {};
  let oldValue = "";

  switch (basisType) {
    case "karta":
      oldValue = `decyzjaPobytowaDo=${foreigner.decyzjaPobytowaDo?.toISOString().slice(0, 10) ?? ""}`;
      updateData.decyzjaPobytowaDo = null;
      updateData.typDokumentuPobytowego = null;
      break;
    case "wiza":
      oldValue = `wizaDo=${foreigner.wizaDo?.toISOString().slice(0, 10) ?? ""}`;
      updateData.wizaDo = null;
      break;
    case "upo":
      oldValue = `upoDoreczone=${foreigner.upoDoreczone?.toISOString().slice(0, 10) ?? ""}, upoUwagi=${foreigner.upoUwagi ?? ""}`;
      updateData.upoDoreczone = null;
      updateData.upoUwagi = null;
      break;
    case "ochrona_ukr":
      oldValue = `ochronaCzasowaUkr=${foreigner.ochronaCzasowaUkr}`;
      updateData.ochronaCzasowaUkr = false;
      break;
  }

  await db.fdkForeigner.update({ where: { id: foreignerId }, data: updateData });
  await db.fdkChangeLog.create({
    data: {
      foreignerId,
      changedBy: user.email ?? "admin",
      field: "residence_basis",
      oldValue,
      newValue: `Usunięto podstawę pobytową: ${basisType}`,
    },
  });

  revalidateFdk(foreignerId);
  return { ok: true };
}

// =============================================================================
// RESIDENCE BASIS V2 — operates on fdk_residence_bases rows
// =============================================================================

const residenceBasisV2Schema = z.object({
  typ: z.string().optional(),
  dataOd: z.string().optional(),
  dataDo: z.string().optional(),
  nrDecyzji: z.string().optional(),
  nrKartyPobytu: z.string().optional(),
  nrWizy: z.string().optional(),
  urzad: z.string().optional(),
  uwagi: z.string().optional(),
});

export async function editResidenceBasisV2Action(
  residenceBasisId: number,
  input: z.infer<typeof residenceBasisV2Schema>
): Promise<FdkResult> {
  const user = await requireAdmin();
  const existing = await db.fdkResidenceBasis.findUnique({ where: { id: residenceBasisId } });
  if (!existing) return { ok: false, error: "not_found" };

  const data: Record<string, unknown> = {};
  if (input.dataOd !== undefined) data.dataOd = input.dataOd ? new Date(input.dataOd) : null;
  if (input.dataDo !== undefined) data.dataDo = input.dataDo ? new Date(input.dataDo) : null;
  if (input.nrDecyzji !== undefined) data.nrDecyzji = input.nrDecyzji || null;
  if (input.nrKartyPobytu !== undefined) data.nrKartyPobytu = input.nrKartyPobytu || null;
  if (input.nrWizy !== undefined) data.nrWizy = input.nrWizy || null;
  if (input.urzad !== undefined) data.urzad = input.urzad || null;
  if (input.uwagi !== undefined) data.uwagi = input.uwagi || null;

  if (Object.keys(data).length > 0) {
    await db.fdkResidenceBasis.update({ where: { id: residenceBasisId }, data });
    await db.fdkChangeLog.create({
      data: {
        foreignerId: existing.foreignerId,
        changedBy: user.email ?? "admin",
        field: "residence_basis_v2",
        oldValue: JSON.stringify({
          dataOd: existing.dataOd?.toISOString().slice(0, 10),
          dataDo: existing.dataDo?.toISOString().slice(0, 10),
          nrDecyzji: existing.nrDecyzji,
          nrKartyPobytu: existing.nrKartyPobytu,
          urzad: existing.urzad,
        }),
        newValue: `Edytowano podstawę pobytową #${residenceBasisId}: ${JSON.stringify(input)}`,
      },
    });
  }

  revalidateFdk(existing.foreignerId);
  return { ok: true };
}

export async function deleteResidenceBasisV2Action(
  residenceBasisId: number
): Promise<FdkResult> {
  const user = await requireAdmin();
  const existing = await db.fdkResidenceBasis.findUnique({ where: { id: residenceBasisId } });
  if (!existing) return { ok: false, error: "not_found" };

  await db.fdkResidenceBasis.delete({ where: { id: residenceBasisId } });
  await db.fdkChangeLog.create({
    data: {
      foreignerId: existing.foreignerId,
      changedBy: user.email ?? "admin",
      field: "residence_basis_v2",
      oldValue: `Usunięto: ${existing.typ} ${existing.dataOd?.toISOString().slice(0, 10) ?? "?"} — ${existing.dataDo?.toISOString().slice(0, 10) ?? "?"} nr=${existing.nrDecyzji ?? ""}`,
      newValue: `Usunięto podstawę pobytową #${residenceBasisId}`,
    },
  });

  revalidateFdk(existing.foreignerId);
  return { ok: true };
}

// =============================================================================
// CALENDAR EVENTS
// =============================================================================

const calendarEventSchema = z.object({
  type: z.enum(["OFFICE_VISIT", "OFFICE_MEETING", "DOCUMENT_EXPIRY", "WORK_START_REMINDER", "CONTRACT_REMINDER", "WORK_NOTIFICATION", "OTHER"]),
  title: z.string().trim().min(1).max(255),
  description: z.string().trim().optional().or(z.literal("")),
  eventDate: z.string().min(1),
  eventTime: z.string().optional().or(z.literal("")),
  place: z.string().trim().optional().or(z.literal("")),
  organ: z.string().trim().optional().or(z.literal("")),
  foreignerId: z.number().int().optional().or(z.literal(0)),
  notes: z.string().trim().optional().or(z.literal("")),
  assignedTo: z.string().trim().optional().or(z.literal("")),
});

export async function createCalendarEventAction(
  input: z.infer<typeof calendarEventSchema>
): Promise<FdkResult & { id?: number }> {
  const user = await requireAdmin();
  const parsed = calendarEventSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };

  const d = parsed.data;
  const foreignerId = d.foreignerId && d.foreignerId > 0 ? d.foreignerId : null;

  let foreignerName: string | null = null;
  let foreignerEmail: string | null = null;
  let foreignerLang: string | null = null;
  if (foreignerId) {
    const f = await db.fdkForeigner.findUnique({
      where: { id: foreignerId },
      select: { imie: true, nazwisko: true, email: true, jezykPreferowany: true },
    });
    if (f) {
      foreignerName = `${f.imie ?? ""} ${f.nazwisko}`.trim();
      foreignerEmail = f.email;
      foreignerLang = f.jezykPreferowany;
    }
  }

  const event = await db.calendarEvent.create({
    data: {
      type: d.type as "OFFICE_VISIT" | "OFFICE_MEETING" | "OTHER",
      title: d.title,
      description: d.description || null,
      eventDate: new Date(d.eventDate),
      eventTime: d.eventTime || null,
      place: d.place || null,
      organ: d.organ || null,
      foreignerId,
      foreignerName,
      createdById: user.id,
      notes: d.notes || null,
      assignedTo: d.assignedTo || null,
    },
  });

  // Auto-send email for OFFICE_VISIT if foreigner has email
  if (d.type === "OFFICE_VISIT" && foreignerEmail) {
    void sendOfficeVisitNotification(
      foreignerEmail,
      foreignerName ?? "",
      foreignerLang ?? "pl",
      new Date(d.eventDate),
      d.eventTime || null,
      d.place || null,
      d.organ || null,
      d.notes || null
    ).then(() => {
      db.calendarEvent.update({
        where: { id: event.id },
        data: { emailSent: true },
      }).catch(() => {});
    }).catch((err) => {
      console.error("[calendar] Failed to send office visit email:", err);
    });
  }

  // Notify assigned staff member by email
  if (d.assignedTo) {
    void sendAssigneeNotification(d.assignedTo, d.title, new Date(d.eventDate), d.eventTime || null, d.place || null).catch((err) => {
      console.error("[calendar] Failed to send assignee notification:", err);
    });
  }

  revalidatePath("/admin/kalendarz");
  return { ok: true, id: event.id };
}

export async function updateCalendarEventAction(
  id: number,
  input: z.infer<typeof calendarEventSchema>
): Promise<FdkResult> {
  await requireAdmin();
  const parsed = calendarEventSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };

  const d = parsed.data;
  const foreignerId = d.foreignerId && d.foreignerId > 0 ? d.foreignerId : null;

  let foreignerName: string | null = null;
  if (foreignerId) {
    const f = await db.fdkForeigner.findUnique({
      where: { id: foreignerId },
      select: { imie: true, nazwisko: true },
    });
    if (f) foreignerName = `${f.imie ?? ""} ${f.nazwisko}`.trim();
  }

  await db.calendarEvent.update({
    where: { id },
    data: {
      type: d.type as "OFFICE_VISIT" | "OFFICE_MEETING" | "OTHER",
      title: d.title,
      description: d.description || null,
      eventDate: new Date(d.eventDate),
      eventTime: d.eventTime || null,
      place: d.place || null,
      organ: d.organ || null,
      foreignerId,
      foreignerName,
      notes: d.notes || null,
      assignedTo: d.assignedTo || null,
    },
  });

  revalidatePath("/admin/kalendarz");
  return { ok: true };
}

/**
 * Create a calendar reminder for a residence procedure status check.
 */
export async function createResidenceReminderAction(
  foreignerId: number,
  input: { reminderDate: string }
): Promise<FdkResult> {
  const user = await requireAdmin();
  const foreigner = await db.fdkForeigner.findUnique({
    where: { id: foreignerId },
    select: { imie: true, nazwisko: true },
  });
  if (!foreigner) return { ok: false, error: "not_found" };

  const name = `${foreigner.imie ?? ""} ${foreigner.nazwisko}`.trim();
  await db.calendarEvent.create({
    data: {
      type: "OTHER",
      title: `Sprawdź status procedury — ${name}`,
      description: "Przypomnienie o aktualizację statusu pobytowego (stempel/procedura)",
      eventDate: new Date(input.reminderDate),
      foreignerId,
      foreignerName: name,
      createdById: user.id,
    },
  });

  revalidatePath("/admin/kalendarz");
  revalidateFdk(foreignerId);
  return { ok: true };
}

export async function deleteCalendarEventAction(id: number): Promise<FdkResult> {
  await requireAdmin();
  await db.calendarEvent.delete({ where: { id } });
  revalidatePath("/admin/kalendarz");
  return { ok: true };
}

export async function toggleCalendarEventDoneAction(id: number): Promise<FdkResult> {
  await requireAdmin();
  const ev = await db.calendarEvent.findUnique({ where: { id } });
  if (!ev) return { ok: false, error: "not_found" };

  await db.calendarEvent.update({
    where: { id },
    data: {
      done: !ev.done,
      doneAt: ev.done ? null : new Date(),
    },
  });
  revalidatePath("/admin/kalendarz");
  return { ok: true };
}

export async function toggleForeignerHiddenAction(foreignerId: number): Promise<FdkResult> {
  const user = await requireAdmin();
  const foreigner = await db.fdkForeigner.findUnique({ where: { id: foreignerId } });
  if (!foreigner) return { ok: false, error: "not_found" };

  const newHidden = !foreigner.hidden;
  await db.fdkForeigner.update({ where: { id: foreignerId }, data: { hidden: newHidden } });
  await db.fdkChangeLog.create({
    data: {
      foreignerId,
      changedBy: user.email ?? "admin",
      field: "hidden",
      oldValue: String(foreigner.hidden),
      newValue: `${newHidden ? "Ukryto" : "Przywrócono"} profil`,
    },
  });

  revalidateFdk(foreignerId);
  return { ok: true };
}

// =============================================================================
// RESIDENCE BASIS (ręczne dodawanie podstaw pobytowych)
// =============================================================================

export async function addResidenceBasisAction(
  foreignerId: number,
  input: { typ: string; data: string; dataDo?: string; notatka?: string }
): Promise<FdkResult> {
  const user = await requireAdmin();

  const foreigner = await db.fdkForeigner.findUnique({ where: { id: foreignerId } });
  if (!foreigner) return { ok: false, error: "not_found" };

  const dataDate = input.data ? new Date(input.data) : null;
  const dataDoDate = input.dataDo ? new Date(input.dataDo) : null;
  const uwagi = input.notatka?.trim() || null;

  // Map typ to foreigner fields
  const typLabel = input.typ.replace(/_/g, " ").toUpperCase();

  if (input.typ === "stempel" || input.typ === "przedluzenie") {
    // Pkt 9b: "w procedurze" wymaga dowodu złożenia wniosku
    // Sprawdź czy istnieje UPO / stempel / zaświadczenie o postępowaniu w załącznikach
    const evidenceTypes = ["POBYT_NA_PRZEDLUZENIU", "ZASWIADCZENIE_POSTEPOWANIE"];
    const evidencePatterns = ["upo", "stempel", "potwierdzenie"];
    const attachments = await db.fdkAttachment.findMany({
      where: { foreignerId },
      select: { nazwaPliku: true, detectedType: true },
    });
    const hasEvidence = attachments.some(
      (a) =>
        (a.detectedType && evidenceTypes.includes(a.detectedType)) ||
        evidencePatterns.some((p) => a.nazwaPliku.toLowerCase().includes(p))
    );
    // Log warning if no evidence, but don't block (admin decision)
    if (!hasEvidence) {
      await db.fdkChangeLog.create({
        data: {
          foreignerId,
          changedBy: user.email ?? "admin",
          field: "residence_basis",
          oldValue: null,
          newValue: `UWAGA: Ustawiono "w procedurze" bez dowodu złożenia wniosku (UPO/stempel/zaświadczenie). Pkt 9b reguł legalizacji wymaga dowodu.`,
        },
      });
    }

    // W procedurze
    const label = input.typ === "stempel"
      ? `Stempel w paszporcie${uwagi ? ` — ${uwagi}` : ""}`
      : `Pobyt na przedłużeniu${uwagi ? ` — ${uwagi}` : ""}`;
    await db.fdkForeigner.update({
      where: { id: foreignerId },
      data: { upoDoreczone: dataDate, upoUwagi: label },
    });
  } else if (input.typ === "wiza" || input.typ === "ruch_bezwizowy") {
    await db.fdkForeigner.update({
      where: { id: foreignerId },
      data: { wizaDo: dataDoDate ?? dataDate },
    });
  } else if (input.typ === "pesel_ukr") {
    await db.fdkForeigner.update({
      where: { id: foreignerId },
      data: { ochronaCzasowaUkr: true },
    });
  } else if (input.typ.startsWith("trc_") || ["pobyt_staly", "rezydent_ue", "uchodzca", "ochrona_uzup", "zgoda_humanitarna", "zgoda_tolerowany", "uk_wystapienie", "ue_eog", "cukr"].includes(input.typ)) {
    // Karta pobytu / decyzja pobytowa
    const typDoc = uwagi || typLabel;
    await db.fdkForeigner.update({
      where: { id: foreignerId },
      data: {
        decyzjaPobytowaDo: dataDoDate ?? dataDate,
        typDokumentuPobytowego: typDoc,
      },
    });
  } else {
    // Inne / fallback
    await db.fdkForeigner.update({
      where: { id: foreignerId },
      data: { upoDoreczone: dataDate, upoUwagi: uwagi ?? "Inna podstawa pobytowa" },
    });
  }

  await db.fdkChangeLog.create({
    data: {
      foreignerId,
      changedBy: user.email ?? "admin",
      field: "residence_basis",
      oldValue: null,
      newValue: `Dodano podstawę pobytową: ${input.typ}${dataDate ? ` od ${input.data}` : ""}${input.dataDo ? ` do ${input.dataDo}` : ""}${uwagi ? ` (${uwagi})` : ""}`,
    },
  });

  revalidateFdk(foreignerId);
  return { ok: true };
}

async function sendOfficeVisitNotification(
  email: string,
  name: string,
  lang: string,
  date: Date,
  time: string | null,
  place: string | null,
  organ: string | null,
  notes: string | null
) {
  const { Resend } = await import("resend");
  const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
  if (!resend) return;

  const dateStr = date.toLocaleDateString(lang === "en" ? "en-GB" : "pl-PL");
  const timeStr = time ? ` o godz. ${time}` : "";

  const subjects: Record<string, string> = {
    pl: "Informacja o wizycie w urzędzie",
    en: "Office visit information",
    ru: "Информация о визите в учреждение",
  };

  const bodies: Record<string, string> = {
    pl: `Dzień dobry${name ? ` ${name}` : ""},\n\nInformujemy o zaplanowanej wizycie w urzędzie:\n\nData: ${dateStr}${timeStr}\n${place ? `Miejsce: ${place}\n` : ""}${organ ? `Organ: ${organ}\n` : ""}${notes ? `\nDodatkowe informacje:\n${notes}\n` : ""}\nPozdrawiamy,\nZespół Legalizacji FDK`,
    en: `Good morning${name ? ` ${name}` : ""},\n\nWe would like to inform you about a scheduled office visit:\n\nDate: ${dateStr}${timeStr}\n${place ? `Place: ${place}\n` : ""}${organ ? `Office: ${organ}\n` : ""}${notes ? `\nAdditional information:\n${notes}\n` : ""}\nBest regards,\nFDK Legalization Team`,
    ru: `Добрый день${name ? ` ${name}` : ""},\n\nСообщаем о запланированном визите в учреждение:\n\nДата: ${dateStr}${timeStr}\n${place ? `Место: ${place}\n` : ""}${organ ? `Учреждение: ${organ}\n` : ""}${notes ? `\nДополнительная информация:\n${notes}\n` : ""}\nС уважением,\nОтдел легализации FDK`,
  };

  const from = process.env.CONTACT_EMAIL_FROM ?? "noreply@getpermit.pl";
  const effectiveLang = lang in subjects ? lang : "pl";

  await resend.emails.send({
    from,
    to: email,
    subject: subjects[effectiveLang],
    text: bodies[effectiveLang],
  });
}

/**
 * Send notification email to the assigned staff member when they're assigned to a calendar event.
 * Looks up staff email by name match in the users table.
 */
async function sendAssigneeNotification(
  assignedTo: string,
  title: string,
  date: Date,
  time: string | null,
  place: string | null
) {
  // Find staff user by name or email
  const staffUser = await db.user.findFirst({
    where: {
      role: { in: ["STAFF", "ADMIN"] },
      OR: [
        { email: assignedTo },
        { email: { contains: assignedTo.split("@")[0], mode: "insensitive" } },
      ],
    },
    select: { email: true, firstName: true },
  });

  if (!staffUser?.email) return;

  const { Resend } = await import("resend");
  const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
  if (!resend) return;

  const dateStr = date.toLocaleDateString("pl-PL");
  const timeStr = time ? ` o godz. ${time}` : "";
  const from = process.env.CONTACT_EMAIL_FROM ?? "noreply@getpermit.pl";

  await resend.emails.send({
    from,
    to: staffUser.email,
    subject: `Przypisano Ci wydarzenie: ${title}`,
    text: `Cześć${staffUser.firstName ? ` ${staffUser.firstName}` : ""},\n\nZostałeś/aś przypisany/a jako osoba prowadząca wydarzenie:\n\nTytuł: ${title}\nData: ${dateStr}${timeStr}\n${place ? `Miejsce: ${place}\n` : ""}\nSprawdź szczegóły w kalendarzu: ${process.env.NEXT_PUBLIC_BASE_URL ?? "https://getpermit.pl"}/admin/kalendarz\n\nPozdrawiamy,\nSystem getpermit.pl`,
  });
}

// =============================================================================
// NOTIFICATION SETTINGS
// =============================================================================

const notificationSettingsSchema = z.object({
  teamNotifyFrequencyDays: z.number().int().min(1).max(365),
  oswiadczenieDaysBefore: z.number().int().min(1).max(365),
  zezwolenieDaysBefore: z.number().int().min(1).max(730),
  pobytDaysBefore: z.number().int().min(1).max(365),
});

export async function updateNotificationSettingsAction(
  input: z.infer<typeof notificationSettingsSchema>
): Promise<FdkResult> {
  await requireAdmin();
  const parsed = notificationSettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };

  await db.notificationSettings.upsert({
    where: { id: 1 },
    update: parsed.data,
    create: { id: 1, ...parsed.data },
  });

  revalidatePath("/admin/ustawienia");
  return { ok: true };
}

// =============================================================================
// ATTACHMENTS
// =============================================================================

export async function deleteFdkAttachmentAction(id: number): Promise<FdkResult> {
  const user = await requireAdmin();
  const att = await db.fdkAttachment.findUnique({ where: { id } });
  if (!att) return { ok: false, error: "not_found" };

  // Delete from Supabase Storage
  try {
    const { createSupabaseAdminClient } = await import("@/lib/supabase/admin");
    const supabase = createSupabaseAdminClient();
    await supabase.storage.from("fdk-attachments").remove([att.storagePath]);
  } catch (err) {
    console.error("[fdk] Storage deletion failed (non-fatal):", err);
  }

  await db.fdkAttachment.delete({ where: { id } });

  // Log deletion to history
  await logAction(
    att.foreignerId,
    user.email,
    "attachment_delete",
    `Usunięto załącznik: ${att.nazwaWyswietlana} (${att.kategoria})`
  );

  revalidateFdk(att.foreignerId);
  return { ok: true };
}
