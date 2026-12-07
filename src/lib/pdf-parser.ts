/**
 * Parse Polish immigration documents from PDF text content.
 * Supports:
 * - Oświadczenie o powierzeniu wykonywania pracy cudzoziemcowi
 * - Zezwolenie na pracę
 * - Decyzja pobytowa (karta pobytu)
 */

export interface ParsedSalary {
  kwota: number;
  jednostka: "miesiecznie" | "godzinowo" | "nieznana";
  bruttoNetto: "brutto" | "netto" | "nieznane";
  raw: string; // oryginalny tekst
  podejrzana?: boolean; // true jeśli kwota poniżej progów sanity
}

export interface ParsedDocumentData {
  // Detected document type
  // ODWOLANIE = appeal/complaint, no employment base should be created
  detectedType?: string; // FdkBaseType enum value
  // Foreigner data
  imie?: string;
  nazwisko?: string;
  dataUrodzenia?: string; // YYYY-MM-DD
  obywatelstwo?: string;
  nrPaszportu?: string;
  /** Nr karty pobytu (blankiet: 2 litery + 7 cyfr, np. RR3962275) */
  nrKartyPobytu?: string;
  /** Nr dokumentu podróży (np. GK2013880 — dla uchodźców / osób bez paszportu) */
  nrDokumentuPodrozy?: string;
  // Dates
  dataOd?: string; // YYYY-MM-DD
  dataDo?: string; // YYYY-MM-DD
  dataOdSource?: "okres_waznosci" | "data_wydania" | "data_podpisu" | "extracted"; // skąd pochodzi dataOd
  // Work details
  rodzajPracy?: string;
  rodzajUmowy?: string;
  stanowisko?: string;
  przedmiotDziela?: string; // przedmiot umowy o dzieło / zakres dzieła
  firma?: string;
  // Document identifiers
  nrOswiadczenia?: string;
  nrDecyzji?: string;
  sygnaturaSprawy?: string; // Sygnatura sprawy (np. WRP-II.8671.45311.2024) — osobne od nrDecyzji
  urzad?: string; // Urząd wydający (np. "Wojewoda Mazowiecki")
  // Salary
  wynagrodzenie?: string;
  wymiarCzasu?: string; // np. "pełny etat", "100 godzin miesięcznie"
  parsedSalary?: ParsedSalary;
  // Confidence flag — if true, dates may be unreliable and need manual verification
  lowConfidence?: boolean;
  // A3: dataOd requires manual completion (e.g. Wojewoda Wielkopolski decisions without start date)
  dataOdManualFlag?: boolean;
}

// Keep backward compatibility
export type OswiadczenieData = ParsedDocumentData;

/**
 * Parse date in various Polish formats to YYYY-MM-DD
 */
function parseDatePL(raw: string): string | undefined {
  // Try dd.mm.yyyy / dd/mm/yyyy / dd-mm-yyyy (with optional spaces)
  const match = raw.match(/(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{4})/);
  if (match) {
    const [, day, month, year] = match;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  // Try yyyy-mm-dd format
  const isoMatch = raw.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return isoMatch[0];
  // Try Polish word dates: "1 stycznia 2026"
  const monthNames: Record<string, string> = {
    "stycznia": "01", "lutego": "02", "marca": "03", "kwietnia": "04",
    "maja": "05", "czerwca": "06", "lipca": "07", "sierpnia": "08",
    "wrze[śs]nia": "09", "pa[źz]dziernika": "10", "listopada": "11", "grudnia": "12",
  };
  for (const [pattern, num] of Object.entries(monthNames)) {
    const wordMatch = raw.match(new RegExp(`(\\d{1,2})\\s+${pattern}\\s+(\\d{4})`, "i"));
    if (wordMatch) {
      return `${wordMatch[2]}-${num}-${wordMatch[1].padStart(2, "0")}`;
    }
  }
  return undefined;
}

function titleCase(s: string): string {
  return s
    .split(/[\s-]+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

/**
 * Detect document type from text content.
 * Order matters: odwołanie/zażalenie must be checked FIRST because appeal documents
 * often contain phrases like "zezwolenie na pracę" or "zezwolenie na pobyt" in context.
 */
export function detectDocumentType(text: string, filenameHint?: string): string | undefined {
  const lower = text.toLowerCase();
  const filenameLower = (filenameHint ?? "").toLowerCase();

  // === PASSPORT / ID — never create employment bases from these ===
  if (/paszport|passport|dow[oó]d[\s_]*osobist|pesel[\s_]*ukr/i.test(filenameLower)) return undefined;

  // === KARTA POLAKA — not a residence card! ===
  if (/karta[\s_]*polak/i.test(filenameLower)) return undefined;

  // === ODWOŁANIE / ZAŻALENIE — check first! ===
  // Filename hint — strongest signal (user named the file with "odwolanie")
  if (filenameLower.includes("odwolanie") || filenameLower.includes("odwo\u0142anie")) return "ODWOLANIE";

  // === POSITIVE DECISION markers — check BEFORE odwołanie text checks! ===
  // Every positive decision contains a standard Pouczenie mentioning "odwołanie"
  // (right to appeal), which must NOT trigger ODWOLANIE classification.
  const isPositiveDecision = /u\s*d\s*z\s*i\s*e\s*l\s*a\s*m/i.test(text)
    || lower.includes("udziela się")
    || lower.includes("zezwalam")
    || lower.includes("udzielam zezwolenia")
    || lower.includes("orzekam o udzieleniu")
    || (lower.includes("decyzja") && /udziel[ae]/i.test(text));

  if (!isPositiveDecision) {
    // Text content patterns
    if (lower.includes("odwo\u0142anie od decyzji") || lower.includes("odwolanie od decyzji")) return "ODWOLANIE";
    if (lower.includes("za\u017Calenie na decyzj\u0119") || lower.includes("zazalenie na decyzje")) return "ODWOLANIE";
    if (lower.includes("procedura odwo\u0142awcza") || lower.includes("procedura odwolawcza")) return "ODWOLANIE";
    // "wnoszę odwołanie" / "składam odwołanie" / "odwołuję się"
    if (/wnosz[ęe]\s+odwo[łl]anie/i.test(text)) return "ODWOLANIE";
    if (/sk[łl]adam\s+odwo[łl]anie/i.test(text)) return "ODWOLANIE";
    if (/odwo[łl]uj[ęe]\s+si[ęe]/i.test(text)) return "ODWOLANIE";
    // "organ odwoławczy"
    if (lower.includes("organ odwo\u0142awczy") || lower.includes("organ odwolawczy")) return "ODWOLANIE";
    // Standalone "odwołanie" near the start of the document (first 500 chars)
    if (/^.{0,500}odwo[łl]anie/si.test(text)) return "ODWOLANIE";
  }

  // === POWIADOMIENIE UA (ZGLOSZENIE_UA) — check BEFORE oświadczenie! ===
  // PSZ-PPWPU is the form code for "powiadomienie o powierzeniu pracy obywatelowi Ukrainy"
  // Filename hint — "zgloszenie_UA" or "zgłoszenie_UA" is strong signal
  if (filenameLower.includes("zg\u0142oszenie_ua") || filenameLower.includes("zgloszenie_ua")
    || filenameLower.includes("zg\u0142oszenie ua") || filenameLower.includes("zgloszenie ua")
    || filenameLower.includes("powiadomienie_ua") || filenameLower.includes("powiadomienie ua")) return "POWIADOMIENIE_UA";
  // PSZ-PPWPU form code from praca.gov.pl
  if (lower.includes("psz-ppwpu") || lower.includes("psz ppwpu")) return "POWIADOMIENIE_UA";
  // "powiadomienie o powierzeniu" / "powiadomienie PUP"
  if (/powiadomi\w*\s+o\s+powierzeni/i.test(text)) return "POWIADOMIENIE_UA";
  if (lower.includes("powiadomienie pup")) return "POWIADOMIENIE_UA";
  // "zgłoszenie o powierzeniu pracy" / "zgłoszenie powierzenia pracy"
  if (/zg[l\u0142]oszeni\w*\s+(?:o\s+)?powierzeni/i.test(text)) return "POWIADOMIENIE_UA";
  // "obywatel ukrainy" + "powierzenie" — strong co-occurrence
  if ((lower.includes("obywatel") && lower.includes("ukrainy") || lower.includes("pesel ukr"))
    && lower.includes("powierzeni")) return "POWIADOMIENIE_UA";

  // === OŚWIADCZENIE PSZ-OPWP — form header is strongest signal, check EARLY ===
  // PSZ-OPWP is the electronic form code from praca.gov.pl for oświadczenia.
  // Must be checked before KARTA_POBYTU because these documents often mention "pobyt".
  if (lower.includes("psz-opwp") || lower.includes("psz opwp")) return "OSWIADCZENIE";
  // "OŚWIADCZENIE PODMIOTU ... O POWIERZENIU" — form header
  if (/o[śs]wiadczenie\s+podmiotu.*?(?:o\s+)?powierzeniu/i.test(text)) return "OSWIADCZENIE";
  // "oświadczenie podmiotu powierzającego wykonywanie pracy cudzoziemcowi" — mocny sygnał
  if (/o[śs]wiadczenie\s+podmiotu\s+powierzaj[aą]cego/i.test(text)) return "OSWIADCZENIE";

  // === B7: KARTA POBYTU BLANKIET (skan karty RS/RR) — filename-based, check early ===
  // Karta tworzy podstawę pobytową SAMODZIELNIE, bez decyzji.
  if (/karta[\s_]*pobytu/i.test(filenameLower) && !/decyzj/i.test(filenameLower)) {
    // B7: CUKR detection — card indicating previous temporary protection holder
    if (/CUKR|poprzednio[\s_]*posiadacz[\s_]*ochrony[\s_]*czasowej/i.test(text)
      || /CUKR/i.test(filenameLower)) {
      return "POBYT_CUKR";
    }
    return "KARTA_POBYTU";
  }

  // === B8: Rejestracja pobytu obywatela UE / UK Withdrawal ===
  if (/zarejestrowani\w*\s+pobytu\s+obywatel/i.test(text) || /dyrektywa?\s+2004\/38/i.test(lower)
    || /rejestr(?:acja|acja)[\s_]*(?:pobytu[\s_]*)?(?:UE|EU)/i.test(filenameLower)) {
    if (/art\.?\s*50\s+TUE|umow[aey]\s+wyst[aą]pieni/i.test(text)
      || /march|GBR/i.test(filenameLower)) {
      return "OD_UK_WYSTAPIENIE";
    }
    return "OD_UE";
  }

  // === ZAŚWIADCZENIE O TOCZĄCYM SIĘ POSTĘPOWANIU (art. 217 KPA) ===
  // Issued by voivode confirming a pending residence application exists.
  // Does NOT grant any right — informational only. Must detect BEFORE TRC block.
  if (
    /za[śs]wiadczenie\s+o\s+tocz[aą]cym\s+si[eę]\s+post[eę]powaniu/i.test(text)
    || (/za[śs]wiadczen/i.test(lower) && lower.includes("art. 217") && lower.includes("kpa"))
    || (/za[śs]wiadczen/i.test(lower) && /podpisane\s+elektronicznie/i.test(text) && /post[eę]powani[aeu]/i.test(lower))
  ) {
    return "ZASWIADCZENIE_POSTEPOWANIE";
  }

  // === EU BLUE CARD — ONLY if document explicitly names "niebieska karta" / "blue card" ===
  // "wysokie kwalifikacje" alone is NOT enough (could be a regular work permit for highly skilled)
  // Blue Card = residence decision (decyzja wojewody), NOT a work permit
  const hasBlueCardPhrase = lower.includes("niebieska karta") || lower.includes("blue card")
    || lower.includes("eu blue card") || lower.includes("karta ue");
  if (hasBlueCardPhrase) {
    // Only classify as Blue Card if it's a residence decision, not a standalone work permit
    if (lower.includes("pobyt") || lower.includes("decyzja") || isPositiveDecision) {
      return "TRC_BLUE_CARD";
    }
  }

  // === KARTA POBYTU / DECYZJA POBYTOWA — check BEFORE zezwolenie na pracę ===
  // "zezwolenie na pobyt czasowy i pracę" is a RESIDENCE PERMIT, not a work permit
  const isTrc = lower.includes("karta pobytu")
    || lower.includes("zezwolenie na pobyt") || lower.includes("zezwolenia na pobyt")
    || (lower.includes("pobyt czasowy") && !lower.includes("niebiesk") && !lower.includes("blue"))
    || (lower.includes("decyzja") && lower.includes("pobyt") && !(/zezwoleni[ea]\s+na\s+prac[eę]/i.test(text) && !lower.includes("na pobyt")));
  if (isTrc) {
    // Klasyfikacja podtypu TRC na podstawie celu pobytu z sentencji
    // B9: Also check UZASADNIENIE section for family/study purpose keywords
    if (/w\s+celu\s+kszta[łl]cenia|na\s+studiach|kszta[łl]cenie\s+si[eę]/i.test(text)) return "TRC_STUDIA";
    if (/po[łl][aą]czeni[ea]\s+z\s+rodzin[aą]|pobyt\s+z\s+cudzoziemcem|cz[łl]onk\w*\s+rodziny/i.test(text)) return "TRC_POBYT_Z_CUDZ";
    if (/wzgl[eę]d[oó]w\s+humanitarnych|ochrona\s+uzupe[łl]niaj/i.test(text)) return "TRC_HUMANITARNE";
    if (/ma[łl][żz]on\w*\s+obywatel\w*\s+(?:polsk|RP|Rzeczypospolit)/i.test(text)
      || /zwi[aą]z(?:ek|ku)\s+ma[łl][żz]e[ńn]ski\w*\s+z\s+obywatel/i.test(text)) return "TRC_MALZONEK_PL";
    if (/dzia[łl]alno[śs][ćc]\s+gospodarcz/i.test(text)) return "TRC_DZIALALNOSC";
    if (/absolwent/i.test(text) && lower.includes("pobyt")) return "TRC_ABSOLWENT";
    // No default — unrecognized TRC subtype goes to verification, not TRC_FDK (section 4.1 rule 2)
    return undefined;
  }

  // === ZEZWOLENIE NA PRACĘ ===
  // Must NOT match "zezwolenie na pobyt czasowy i pracę" (already caught above)
  if (lower.includes("zezwolenie na pracę") || lower.includes("zezwolenia na pracę")) return "ZEZWOLENIE_A";
  if (lower.includes("zezwolenie na prace") || lower.includes("zezwolenia na prace")) return "ZEZWOLENIE_A";
  if (/zezwoleni[ea]\s+na\s+prac[eę]/i.test(text) && !lower.includes("na pobyt")) return "ZEZWOLENIE_A";
  if (/typ\s+[a-e]/i.test(text) && lower.includes("zezwoleni") && !lower.includes("na pobyt")) return "ZEZWOLENIE_A";

  // === OŚWIADCZENIE — must have "powierzeniu" to avoid matching other mentions ===
  if ((lower.includes("oświadczenie") || lower.includes("oswiadczenie")) && lower.includes("powierzeniu")) return "OSWIADCZENIE";

  return undefined;
}

/**
 * Extract personal data common to all document types.
 */
function extractPersonalData(normalized: string, result: ParsedDocumentData): void {
  // Imię
  const imieMatch = normalized.match(/[Ii]mi[ęe]\s*(?:\/\s*imiona|\(imiona\))?[:\s]+([A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]+(?:[\s-][A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]+)?)/);
  if (imieMatch) result.imie = titleCase(imieMatch[1].trim());

  // Nazwisko (try section 2.2 first, then generic)
  const nazwiskoMatch = normalized.match(/2\.2[.\s]*[Nn]azwisko[:\s]+([A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]+(?:[-\s][A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]+)*)/);
  if (nazwiskoMatch) {
    result.nazwisko = titleCase(nazwiskoMatch[1].trim());
  } else {
    const fallback = normalized.match(/[Nn]azwisko[:\s]+([A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]+(?:[-\s][A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]+)?)/);
    if (fallback) result.nazwisko = titleCase(fallback[1].trim());
  }

  // Fallback: ALL CAPS words after "Imię" or "Nazwisko" label (any format)
  if (!result.imie) {
    const imieAllCaps = normalized.match(/[Ii]mi[ęe][^:]*[:\s]+([A-ZĄĆĘŁŃÓŚŹŻ]{2,})/);
    if (imieAllCaps) result.imie = titleCase(imieAllCaps[1].trim());
  }
  if (!result.nazwisko) {
    const nazwiskoAllCaps = normalized.match(/[Nn]azwisko[^:]*[:\s]+([A-ZĄĆĘŁŃÓŚŹŻ]{2,})/);
    if (nazwiskoAllCaps) result.nazwisko = titleCase(nazwiskoAllCaps[1].trim());
  }

  // Data urodzenia
  const dobMatch = normalized.match(/[Dd]ata\s+urodzenia\s*(?:\(.*?\))?[:\s]*(\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4})/);
  if (dobMatch) result.dataUrodzenia = parseDatePL(dobMatch[1]);

  // Obywatelstwo
  const obywMatch = normalized.match(/[Oo]bywatelstwo[:\s]+([A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]+(?:[\s][A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]+){0,2})(?=\s|$|[,;.\d])/);
  if (obywMatch) {
    let citizenship = obywMatch[1].trim();
    // Remove trailing words that are clearly not part of citizenship
    citizenship = citizenship.replace(/\s+(zezwolenie|pobyt|prac[aęy]|decyzj[aięy]|czasow[aąeiy]|sta[łl][aąeiy]|kart[aąeiy]|na).*$/i, "").trim();
    if (citizenship.length > 1) result.obywatelstwo = citizenship;
  }

  // Paszport — min 5 chars to avoid junk like "069"
  const paszportMatch = normalized.match(/(?:[Ss]eria\s+i\s+numer|[Nn]umer\s+dokumentu\s+podr[óo][żz]y|paszport(?:u)?)[:\s]+([A-Z0-9]{5,})/);
  if (paszportMatch) result.nrPaszportu = paszportMatch[1].trim();
}

/**
 * Extract date range (Od...Do) common to all document types.
 */
function extractDateRange(normalized: string, result: ParsedDocumentData): void {
  // Standard format: "Od ... Do ..." or "od dnia ... do dnia ..."
  const dateRangeMatch = normalized.match(
    /[Oo]d\s*(?:dnia\s+)?(?:\(.*?\))?[:\s]*(\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{4})\s*(?:r\.?\s+)?[Dd]o\s*(?:dnia\s+)?(?:\(.*?\))?[:\s]*(\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{4})/
  );
  if (dateRangeMatch) {
    result.dataOd = parseDatePL(dateRangeMatch[1]);
    result.dataDo = parseDatePL(dateRangeMatch[2]);
  }

  // ISO format: "Od: YYYY-MM-DD ... Do: YYYY-MM-DD" (OP.G format)
  if (!result.dataOd) {
    const isoRangeMatch = normalized.match(
      /[Oo]d\s*(?:\(.*?\))?[:\s]*(\d{4}-\d{2}-\d{2})\s+[Dd]o\s*(?:\(.*?\))?[:\s]*(\d{4}-\d{2}-\d{2})/
    );
    if (isoRangeMatch) {
      result.dataOd = isoRangeMatch[1];
      result.dataDo = isoRangeMatch[2];
    }
  }

  // Ewidencja dates take priority for oświadczenia
  const ewidencjaMatch = normalized.match(
    /ewidencji\s+o[śs]wiadcze[ńn].*?[Oo]d\s*(?:\(.*?\))?[:\s]*(\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4})\s+[Dd]o\s*(?:\(.*?\))?[:\s]*(\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4})/i
  );
  if (ewidencjaMatch) {
    result.dataOd = parseDatePL(ewidencjaMatch[1]);
    result.dataDo = parseDatePL(ewidencjaMatch[2]);
  }

  // Ewidencja dates in ISO format
  if (!result.dataOd || (result.dataOd && normalized.includes("ewidencji"))) {
    const ewidIsoMatch = normalized.match(
      /ewidencji\s+o[śs]wiadcze[ńn].*?[Oo]d\s*(?:\(.*?\))?[:\s]*(\d{4}-\d{2}-\d{2})\s+[Dd]o\s*(?:\(.*?\))?[:\s]*(\d{4}-\d{2}-\d{2})/i
    );
    if (ewidIsoMatch) {
      result.dataOd = ewidIsoMatch[1];
      result.dataDo = ewidIsoMatch[2];
    }
  }

  // Try "ważne od ... do ..." or "okres ważności od ... do ..."
  if (!result.dataOd) {
    const waznoscMatch = normalized.match(
      /(?:wa[żz]n[eao]|okres\s+wa[żz]no[śs]ci|obowi[aą]zuje)\s+(?:od\s+)?(?:\(.*?\))?[:\s]*(\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4})(?:\s*(?:r\.?|roku))?\s+(?:do\s+)?(?:\(.*?\))?[:\s]*(\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4})/i
    );
    if (waznoscMatch) {
      result.dataOd = parseDatePL(waznoscMatch[1]);
      result.dataDo = parseDatePL(waznoscMatch[2]);
    }
  }

  // Try "data wydania" + "data ważności" as separate fields
  if (!result.dataOd) {
    const wydaniaMatch = normalized.match(/[Dd]ata\s+wydania\s*(?:\(.*?\))?[:\s]*(\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4})/);
    if (wydaniaMatch) result.dataOd = parseDatePL(wydaniaMatch[1]);
  }
  if (!result.dataDo) {
    const waznosciMatch = normalized.match(/[Dd]ata\s+wa[żz]no[śs]ci\s*(?:\(.*?\))?[:\s]*(\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4})/);
    if (waznosciMatch) result.dataDo = parseDatePL(waznosciMatch[1]);
  }

  // Try "na okres od ... do ..."
  if (!result.dataOd) {
    const naOkresMatch = normalized.match(
      /na\s+okres\s+od\s+(?:\(.*?\))?[:\s]*(\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4})(?:\s*r\.?)?\s+do\s+(?:\(.*?\))?[:\s]*(\d{1,2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{4})/i
    );
    if (naOkresMatch) {
      result.dataOd = parseDatePL(naOkresMatch[1]);
      result.dataDo = parseDatePL(naOkresMatch[2]);
    }
  }
}

/**
 * Remove inline doubled text from PDF rendering artifacts.
 * E.g. "Umowa o dziełoUmowa o dzieło" → "Umowa o dzieło"
 */
function dedup(s: string): string {
  const trimmed = s.trim();
  if (trimmed.length < 4) return trimmed;
  const half = Math.floor(trimmed.length / 2);
  // Exact halving
  if (trimmed.substring(0, half) === trimmed.substring(half)) {
    return trimmed.substring(0, half);
  }
  // Try with ±1 char tolerance (odd length)
  if (trimmed.length % 2 === 1) {
    if (trimmed.substring(0, half) === trimmed.substring(half + 1)) {
      return trimmed.substring(0, half);
    }
  }
  return trimmed;
}

export function parseOswiadczenieText(text: string, filenameHint?: string): ParsedDocumentData {
  const result: ParsedDocumentData = {};
  const normalized = text.replace(/\s+/g, " ").trim();

  // Detect document type
  result.detectedType = detectDocumentType(normalized, filenameHint);

  // === ODWOLANIE / ZAŻALENIE — extract dates + decision number, then return ===
  if (result.detectedType === "ODWOLANIE") {
    extractPersonalData(normalized, result);

    // For appeals, extract the appeal deadline/validity date specifically.
    // Look for "do dnia DD.MM.YYYY" or "termin ... DD.MM.YYYY" patterns first.
    const terminMatch = normalized.match(/(?:termin|do\s+dnia|wa[żz]n[eao]\s+do|obowi[aą]zuje\s+do)\s*[:\s]*(\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{4})/i);
    if (terminMatch) {
      result.dataDo = parseDatePL(terminMatch[1]);
    }

    // Try generic date range extraction only if we didn't find specific dates
    if (!result.dataDo) {
      extractDateRange(normalized, result);
    }

    // If multiple dates found, prefer the latest one as dataDo for appeals
    // (the appeal deadline is typically the furthest future date)
    const allDates: string[] = [];
    const dateRegex = /(\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{4})/g;
    let dateMatch: RegExpExecArray | null;
    while ((dateMatch = dateRegex.exec(normalized)) !== null) {
      const parsed = parseDatePL(dateMatch[1]);
      if (parsed) allDates.push(parsed);
    }
    // Also try Polish word dates
    const wordDateRegex = /(\d{1,2})\s+(stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|wrze[śs]nia|pa[źz]dziernika|listopada|grudnia)\s+(\d{4})/gi;
    while ((dateMatch = wordDateRegex.exec(normalized)) !== null) {
      const parsed = parseDatePL(dateMatch[0]);
      if (parsed) allDates.push(parsed);
    }

    if (allDates.length > 0) {
      // Filter out dates that are clearly NOT document period dates:
      // - Dates before 2000 (likely DOB or historical references)
      // - The person's date of birth (if extracted)
      const validDates = allDates.filter((d) => {
        if (d < "2000-01-01") return false;
        if (result.dataUrodzenia && d === result.dataUrodzenia) return false;
        return true;
      });

      if (validDates.length > 0) {
        // Sort dates descending, take the latest as dataDo (appeal deadline)
        validDates.sort((a, b) => b.localeCompare(a));
        if (!result.dataDo || validDates[0] > result.dataDo) {
          result.dataDo = validDates[0];
        }
        // Take earliest valid date as dataOd (when appeal was filed)
        if (!result.dataOd && validDates.length > 1) {
          validDates.sort((a, b) => a.localeCompare(b));
          result.dataOd = validDates[0];
        }
      }
    }

    // Try to extract the original decision number being appealed
    const nrDecMatch = normalized.match(/(?:nr\s+decyzji|numer\s+decyzji|sygnatura|znak\s+sprawy|decyzji\s+nr|decyzj[ięi]\s+nr)[.:\s]+([A-Z0-9]{2,}[-./][A-Z0-9./\-]{3,})/i);
    if (nrDecMatch) result.nrDecyzji = nrDecMatch[1].trim();

    // For odwolanie, mark as low confidence if we couldn't extract personal data
    if (!result.imie && !result.nazwisko) {
      result.lowConfidence = true;
    }

    sanitizeDates(result);
    sanitizeFirma(result);
    sanitizePassportNumber(result);
    sanitizeDocumentNumber(result);
    return result;
  }

  // === ZGLOSZENIE_UA (PSZ-PPWPU) — dedicated parser for Ukrainian notifications ===
  if (result.detectedType === "ZGLOSZENIE_UA" || result.detectedType === "POWIADOMIENIE_UA") {
    extractPersonalData(normalized, result);
    extractDateRange(normalized, result);

    // Powiadomienie UA: data podjęcia pracy z sekcji PSZ-PPWPU
    // Format: "Data podjęcia pracy (dd / mm / rrrr): 11 / 09 / 2026"
    if (!result.dataOd) {
      const dataPodjeciaMatch = normalized.match(/[Dd]ata\s+podj[ęe]cia\s+pracy[^:]*:\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})/);
      if (dataPodjeciaMatch) {
        result.dataOd = `${dataPodjeciaMatch[3]}-${dataPodjeciaMatch[2].padStart(2, "0")}-${dataPodjeciaMatch[1].padStart(2, "0")}`;
      }
    }
    if (!result.dataOd) {
      const dataRozpMatch = normalized.match(/(?:data\s+rozpocz[ęe]cia\s+pracy|od\s+dnia|rozpocz[ęe]cie\s+pracy)[:\s]*(\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{4})/i);
      if (dataRozpMatch) result.dataOd = parseDatePL(dataRozpMatch[1]);
    }
    // Powiadomienie UA jest bezterminowe — dataDo pozostaje puste (nie wymuszaj BRAK_DANYCH)

    // Sekcja 3.2: Stanowisko/rodzaj pracy
    // Format PSZ-PPWPU: "Stanowisko / rodzaj pracy: \nWykonawca przyjmuje do wykonania dzieło: ..."
    const stanUaMatch = normalized.match(/[Ss]tanowisko\s*\/?\s*rodzaj\s+pracy\s*:\s*(.+?)(?=\s*3\.3\b|\s*NAZWA I KOD)/is);
    if (stanUaMatch) {
      let stan = stanUaMatch[1].replace(/\s+/g, " ").trim();
      // Odrzuć jeśli złapano etykietę pola zamiast wartości
      if (!/^(WYMIAR|Symbol|PKD|Rodzaj|Wysokość|Okres)/i.test(stan) && stan.length > 2) {
        result.stanowisko = stan;
      }
    }
    // Fallback: generyczny
    if (!result.stanowisko) {
      const stanFallback = normalized.match(/(?:stanowisko|rodzaj\s+(?:wykonywanej\s+)?pracy)[^:]*[:\s]+([^,\n]{3,120}?)(?=\s*(?:\d+\.\d+|Wymiar|Symbol|PKD|Rodzaj\s+umowy|$))/i);
      if (stanFallback) {
        let stan = stanFallback[1].replace(/\s+/g, " ").trim();
        if (!/^(WYMIAR|Symbol|PKD|Rodzaj|Wysokość|Okres)/i.test(stan) && stan.length > 2) {
          result.stanowisko = stan;
        }
      }
    }

    // Walidacja stanowiska — odrzuć fragmenty urwane, z małej litery, ze spójnikami
    if (result.stanowisko) {
      const s = result.stanowisko;
      // Odrzuć jeśli zaczyna się od małej litery (fragment urwany z opisu dzieła)
      if (/^[a-ząćęłńóśźż]/.test(s) && !/^(twórca|programista|spawacz|kierowca|kucharz|kelner|sprzedawca|pracownik)/.test(s)) {
        result.stanowisko = undefined;
      }
      // Odrzuć jeśli wiszący cudzysłów na końcu
      if (result.stanowisko && /["""]$/.test(result.stanowisko) && !/^["""]/.test(result.stanowisko)) {
        result.stanowisko = result.stanowisko.replace(/["""]$/, "").trim();
      }
    }

    // Sekcja 3.5: Podstawa prawna / rodzaj umowy
    // Format PSZ-PPWPU: "Podstawa prawna: Umowa o dzieło"
    const umowaUaMatch = normalized.match(/[Pp]odstawa\s+prawna[:\s]+([^\n\[]{3,60}?)(?=\s*\[|\s*3\.6)/i);
    if (umowaUaMatch) {
      let umowa = umowaUaMatch[1].replace(/\s+/g, " ").trim();
      if (!/^(WYMIAR|Symbol|PKD|Stanowisko|nie dotyczy)/i.test(umowa) && umowa.length > 2) {
        result.rodzajUmowy = umowa;
      }
    }
    // Fallback: "Rodzaj umowy"
    if (!result.rodzajUmowy) {
      const umowaFallback = normalized.match(/[Rr]odzaj\s+umowy[^:]*[:\s]+([^,\n]{3,80}?)(?=\s*(?:\d+\.\d+|Wymiar|Wysokość|Okres|Stanowisko|$))/i);
      if (umowaFallback) {
        let umowa = umowaFallback[1].replace(/\s+/g, " ").trim();
        if (!/^(WYMIAR|Symbol|PKD|Stanowisko|Wysokość|Okres|nie dotyczy)/i.test(umowa) && umowa.length > 2) {
          result.rodzajUmowy = umowa;
        }
      }
    }

    // Firma (sekcja 1.1 lub generyczna)
    const firmaUaMatch = normalized.match(/(?:1\.1[.\s]*)?[Nn]azwa[:\s]+([A-ZĄĆĘŁŃÓŚŹŻ][^\n,]{3,100}?)(?=\s*1\.2|\s*[Aa]dres)/);
    if (firmaUaMatch) result.firma = firmaUaMatch[1].trim();

    // Wynagrodzenie — szukamy w sekcji 3.8 lub "stawka godzinowa/miesięczna"
    const wynUaMatch = normalized.match(/(?:[Ww]ynagrodzeni[ea]|[Ss]tawka\s+(?:godzinowa|miesi[ęe]czna)|3\.8[.\s]*[Ww]ynagrodzeni)[^:]*[:\s]+([0-9][\d\s,.]*(?:PLN|z[łl]|brutto|netto|miesi[ęe]cznie|godzinow)?[^\n]{0,50})/i);
    if (wynUaMatch) {
      let wyn = wynUaMatch[1].replace(/\s+/g, " ").trim();
      // Odrzuć jeśli to nie wynagrodzenie (np. "12 Liczba osób...")
      const isFalsePositive = /^\d+\s+(Liczba|os[oó]b|wszystkich|wykonuj)/i.test(wyn);
      if (!isFalsePositive) {
        // Dodaj jednostkę jeśli brak
        if (/^\d+(?:[.,]\d+)?$/.test(wyn)) {
          const isHourly = /godzinowa/i.test(wynUaMatch[0]);
          wyn = wyn + " PLN" + (isHourly ? "/h brutto" : " brutto");
        }
        result.wynagrodzenie = wyn;
      }
    }
    // Fallback: kwota z "PLN" lub "zł" — ale NIE z kontekstu "Liczba osób"
    if (!result.wynagrodzenie) {
      const wynFallback = normalized.match(/(\d[\d\s,.]+)\s*(?:PLN|z[łl])\s*(?:brutto|netto)?/i);
      if (wynFallback && !/Liczba|os[oó]b/i.test(wynFallback[0])) {
        result.wynagrodzenie = wynFallback[0].replace(/\s+/g, " ").trim();
      }
    }

    // Stanowisko cleanup — usuń etykiety po dwukropku
    if (result.stanowisko?.includes(":")) {
      result.stanowisko = result.stanowisko.split(":").pop()!.trim();
    }

    if (result.stanowisko) result.stanowisko = deduplicateStanowisko(result.stanowisko);
    if (result.wynagrodzenie) result.parsedSalary = parseSalary(result.wynagrodzenie);
    sanitizeDates(result);
    sanitizeFirma(result);
    sanitizePassportNumber(result);
    sanitizeDocumentNumber(result);
    return result;
  }

  // === ZEZWOLENIE / BLUE_CARD — same structured layout (decision documents) ===
  if (result.detectedType === "ZEZWOLENIE" || result.detectedType === "ZEZWOLENIE_A" || result.detectedType === "ZEZWOLENIE_A_KONT"
    || result.detectedType === "BLUE_CARD" || result.detectedType === "TRC_BLUE_CARD"
    || result.detectedType === "KARTA_POBYTU" || result.detectedType === "TRC_FDK"
    || result.detectedType?.startsWith("TRC_")) {
    const zezResult = parseZezwolenie(normalized, result);
    sanitizeDates(zezResult);
    sanitizeFirma(zezResult);
    sanitizePassportNumber(zezResult);
    return zezResult;
  }

  // === OŚWIADCZENIE / unknown ===
  extractPersonalData(normalized, result);

  // Fallback: extract names from filename pattern "(IMIE NAZWISKO)"
  if (!result.imie && !result.nazwisko && filenameHint) {
    const fnNameMatch = filenameHint.match(/\(([A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+)\s+([A-ZĄĆĘŁŃÓŚŹŻ][A-ZĄĆĘŁŃÓŚŹŻ]+)\)/);
    if (fnNameMatch) {
      result.imie = titleCase(fnNameMatch[1].trim());
      result.nazwisko = titleCase(fnNameMatch[2].trim());
    }
    // Also try "(NAZWISKO IMIE)" — uppercase both parts
    if (!result.imie) {
      const fnNameMatch2 = filenameHint.match(/\(([A-ZĄĆĘŁŃÓŚŹŻ]{2,})\s+([A-ZĄĆĘŁŃÓŚŹŻ]{2,})\)/);
      if (fnNameMatch2) {
        // Assume IMIE NAZWISKO order (first shorter, second longer or both similar)
        result.imie = titleCase(fnNameMatch2[1].trim());
        result.nazwisko = titleCase(fnNameMatch2[2].trim());
      }
    }
  }

  extractDateRange(normalized, result);

  // Fallback for OP.G format: look for date pairs near "okres" or "powierzenia"
  if (!result.dataOd && result.detectedType === "OSWIADCZENIE") {
    // Try: any "Od" followed by a date, then "Do" followed by a date, within 200 chars
    const DATE_PATTERN = "(?:\\d{1,2}\\s*[.\\/\\-]\\s*\\d{1,2}\\s*[.\\/\\-]\\s*\\d{4}|\\d{4}-\\d{2}-\\d{2})";
    const looseDateRange = normalized.match(
      new RegExp(`[Oo]d[^A-Za-z]*(${DATE_PATTERN})[^A-Za-z]*[Dd]o[^A-Za-z]*(${DATE_PATTERN})`)
    );
    if (looseDateRange) {
      result.dataOd = parseDatePL(looseDateRange[1]);
      result.dataDo = parseDatePL(looseDateRange[2]);
    }
  }
  // Fallback: look for standalone date pairs in "okres powierzenia pracy" section
  if (!result.dataOd && result.detectedType === "OSWIADCZENIE") {
    const OKRES_DATE = "(?:\\d{1,2}\\s*[.\\/\\-]\\s*\\d{1,2}\\s*[.\\/\\-]\\s*\\d{4}|\\d{4}-\\d{2}-\\d{2})";
    const okresMatch = normalized.match(
      new RegExp(`(?:okres|powierzeni)[\\s\\S]{0,100}?(${OKRES_DATE})[\\s\\S]{0,50}?(${OKRES_DATE})`, "i")
    );
    if (okresMatch) {
      const d1 = parseDatePL(okresMatch[1]);
      const d2 = parseDatePL(okresMatch[2]);
      if (d1 && d2 && d1 < d2) {
        result.dataOd = d1;
        result.dataDo = d2;
      }
    }
  }

  // Nr oświadczenia (ONLY for OSWIADCZENIE)
  if (result.detectedType === "OSWIADCZENIE") {
    const nrWpisuMatch = normalized.match(/(?:Numer wpisu|nr dok|Numer dokumentu)[.:\s]+([A-Z0-9][A-Z0-9.\-\/]+)/i);
    if (nrWpisuMatch) result.nrOswiadczenia = nrWpisuMatch[1].trim();
    // PSZ-OPWP header often has "PZC.XXXX.XXXXX.XX.YYYY" or "PZC-XXXX-XXXXX-XX-YYYY"
    if (!result.nrOswiadczenia) {
      const pzcMatch = normalized.match(/(PZC[.\-]\d{4}[.\-]\d{3,5}[.\-][A-Z]{2,3}[.\-]\d{4})/i);
      if (pzcMatch) result.nrOswiadczenia = pzcMatch[1].replace(/-/g, ".").trim();
    }
    // Also try OP.G format: "OP.G.4390.XXXXX.XX.YYYY"
    if (!result.nrOswiadczenia) {
      const opgMatch = normalized.match(/(OP\.G\.\d{4}\.\d{3,5}\.[A-Z]{2,3}\.\d{4})/i);
      if (opgMatch) result.nrOswiadczenia = opgMatch[1].trim();
    }
    // Fallback: extract from filename if it contains PZC or OP.G pattern
    if (!result.nrOswiadczenia && filenameHint) {
      const fnMatch = filenameHint.match(/(PZC[.\-]\d{4}[.\-]\d{3,5}[.\-][A-Z]{2,3}[.\-]\d{4})/i);
      if (fnMatch) result.nrOswiadczenia = fnMatch[1].replace(/-/g, ".").trim();
      const fnOpgMatch = filenameHint.match(/(OP\.G\.\d{4}\.\d{3,5}\.[A-Z]{2,3}\.\d{4})/i);
      if (!result.nrOswiadczenia && fnOpgMatch) result.nrOswiadczenia = fnOpgMatch[1].trim();
    }
  }

  // Stanowisko / rodzaj pracy (oświadczenie pkt 3.1)
  const rodzajPracyMatch = normalized.match(/3\.1[.\s]*(?:Stanowisko\s*\/?\s*)?(?:[Rr]odzaj\s+pracy[^:]*)?[:\s]+(.+?)(?=\s*3\.2\b)/);
  if (rodzajPracyMatch) {
    const cleaned = rodzajPracyMatch[1].replace(/\s+/g, " ").trim();
    if (cleaned.length > 2 && cleaned.length < 300) {
      result.rodzajPracy = cleaned;
      result.stanowisko = cleaned;
    }
  }
  if (!result.stanowisko) {
    const stanowiskoMatch = normalized.match(/[Ss]tanowisko[:\s]+([^,.\n]+)/);
    if (stanowiskoMatch && stanowiskoMatch[1].trim().length > 2) {
      result.stanowisko = stanowiskoMatch[1].trim();
    }
  }

  // Rodzaj umowy (oświadczenie pkt 3.6)
  const rodzajUmowyMatch = normalized.match(/3\.6[.\s]*(?:[Rr]odzaj\s+umowy[^:]*)?[:\s]+(.+?)(?=\s*3\.7\b)/);
  if (rodzajUmowyMatch) {
    const cleaned = rodzajUmowyMatch[1].replace(/\s+/g, " ").trim();
    if (cleaned.length > 2 && cleaned.length < 300) result.rodzajUmowy = cleaned;
  }

  // Firma (oświadczenie pkt 1.1)
  const firmaMatch = normalized.match(/(?:1\.1[.\s]*)?[Nn]azwa[:\s]+([A-ZĄĆĘŁŃÓŚŹŻ][^\n,]{3,100}?)(?=\s*1\.2|\s*[Aa]dres)/);
  if (firmaMatch) result.firma = firmaMatch[1].trim();

  // Wynagrodzenie (oświadczenie pkt 3.8)
  const wynagrodzenieMatch = normalized.match(
    /(?:[Ww]ynagrodzeni[ea]|3\.8[.\s]*(?:[Nn]ajni[żz]sze\s+)?[Ww]ynagrodzeni[ea])[^:]*[:\s]+([0-9][0-9\s,.]*(?:PLN|z[łl]|brutto|netto|miesi[ęe]cznie)?(?:\s*\/?\s*(?:PLN|brutto|netto|miesi[ęe]cznie))*)/i
  );
  if (wynagrodzenieMatch) {
    const cleaned = wynagrodzenieMatch[1].replace(/\s+/g, " ").trim();
    if (cleaned.length > 2 && cleaned.length < 200) result.wynagrodzenie = cleaned;
  }

  // PSZ-OPWP format: "stawka godzinowa: 150,00" or "stawka miesięczna: 4806,00" (no PLN suffix)
  if (!result.wynagrodzenie && result.detectedType === "OSWIADCZENIE") {
    const stawkaMatch = normalized.match(/stawka\s+(?:godzinowa|miesi[ęe]czna)[:\s]+(\d[\d\s,.]+)/i);
    if (stawkaMatch) {
      const isHourly = /godzinowa/i.test(stawkaMatch[0]);
      result.wynagrodzenie = stawkaMatch[1].replace(/\s+/g, "").trim() + " PLN" + (isHourly ? "/godz. brutto" : " brutto");
    }
  }
  // PSZ-OPWP: "3.8. Wysokość wynagrodzenia brutto ... stawka godzinowa: NNN,NN"
  if (!result.wynagrodzenie && result.detectedType === "OSWIADCZENIE") {
    const wyn38Flex = normalized.match(/3\.8[.\s]*[^:]*[:\s].*?(\d[\d\s,.]+)/i);
    if (wyn38Flex) {
      result.wynagrodzenie = wyn38Flex[1].replace(/\s+/g, "").trim() + " PLN brutto";
    }
  }
  // Generic: "KWOTA PLN brutto" or "KWOTA zł brutto"
  if (!result.wynagrodzenie && result.detectedType === "OSWIADCZENIE") {
    const wynGeneric = normalized.match(/(\d[\d\s,.]+)\s*(?:PLN|z[łl])\s*(?:brutto|netto)?/i);
    if (wynGeneric) {
      result.wynagrodzenie = wynGeneric[0].replace(/\s+/g, " ").trim();
    }
  }

  // Clean up wynagrodzenie — remove trailing section numbers and dots
  if (result.wynagrodzenie) {
    result.wynagrodzenie = result.wynagrodzenie.replace(/\s+\d+\.\s*$/, "").trim();
    result.wynagrodzenie = result.wynagrodzenie.replace(/\.\s*$/, "").trim();
  }

  // Jeśli wynagrodzenie to sama liczba <1000 bez jednostki → stawka/h
  if (result.wynagrodzenie) {
    const bareNum = result.wynagrodzenie.match(/^(\d+(?:[.,]\d+)?)\s*$/);
    if (bareNum) {
      const num = parseFloat(bareNum[1].replace(",", "."));
      if (num > 0 && num < 1000) {
        result.wynagrodzenie = `${result.wynagrodzenie} PLN/h brutto`;
      }
    }
  }

  // Parse salary into structured form
  if (result.wynagrodzenie) {
    result.parsedSalary = parseSalary(result.wynagrodzenie);
  }

  // Deduplicate stanowisko
  if (result.stanowisko) {
    result.stanowisko = deduplicateStanowisko(result.stanowisko);
  }
  // Stanowisko cleanup — jeśli zaczyna się od etykiety z dwukropkiem, weź wartość po dwukropku
  if (result.stanowisko?.includes(":")) {
    const colonIdx = result.stanowisko.indexOf(":");
    const before = result.stanowisko.substring(0, colonIdx).trim();
    const after = result.stanowisko.substring(colonIdx + 1).trim();
    if (/^(Stanowisko|Rodzaj|SYMBOL|Symbol|PKD|Wymiar|rodzaj pracy|w rodzaju pracy)/i.test(before) && after.length > 2) {
      result.stanowisko = after;
    }
  }

  // Walidacja: odrzuć UUID/hash w nr dokumentu
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}/i;
  const hashPattern = /^[0-9a-f]{20,}/i;
  if (result.nrOswiadczenia && (uuidPattern.test(result.nrOswiadczenia) || hashPattern.test(result.nrOswiadczenia))) {
    result.nrOswiadczenia = undefined;
  }
  if (result.nrDecyzji && (uuidPattern.test(result.nrDecyzji) || hashPattern.test(result.nrDecyzji))) {
    result.nrDecyzji = undefined;
  }

  sanitizeDates(result);
  sanitizeFirma(result);
  sanitizePassportNumber(result);
  sanitizeDocumentNumber(result);
  return result;
}

/**
 * Check if a date is plausibly a DOB or within 18 years of DOB (i.e. before working age).
 * Used to reject dates that are clearly NOT document validity dates.
 */
function isDateNearDob(dateStr: string, dobStr: string): boolean {
  const dob = new Date(dobStr);
  const date = new Date(dateStr);
  // Exact match
  if (dateStr === dobStr) return true;
  // Within 18 years of DOB (before person could legally work)
  const minWorkDate = new Date(dob);
  minWorkDate.setFullYear(minWorkDate.getFullYear() + 18);
  return date < minWorkDate;
}

/**
 * Sanity-check extracted dates. Remove clearly invalid values.
 */
function sanitizeDates(result: ParsedDocumentData): void {
  // dataOd before 2000 is almost certainly a parsing error (e.g. DOB picked up)
  if (result.dataOd && result.dataOd < "2000-01-01") {
    result.dataOd = undefined;
    result.lowConfidence = true;
  }
  // dataDo before 2000 is also invalid for document periods
  if (result.dataDo && result.dataDo < "2000-01-01") {
    result.dataDo = undefined;
    result.lowConfidence = true;
  }
  // dataOd must not equal DOB or be within 18 years of DOB
  if (result.dataOd && result.dataUrodzenia && isDateNearDob(result.dataOd, result.dataUrodzenia)) {
    result.dataOd = undefined;
    result.lowConfidence = true;
  }
  // dataDo must not equal DOB or be within 18 years of DOB
  if (result.dataDo && result.dataUrodzenia && isDateNearDob(result.dataDo, result.dataUrodzenia)) {
    result.dataDo = undefined;
    result.lowConfidence = true;
  }
  // dataOd must be before dataDo (if both exist)
  if (result.dataOd && result.dataDo && result.dataOd > result.dataDo) {
    // Swap or clear — likely parsing confusion
    result.dataOd = undefined;
    result.lowConfidence = true;
  }

  // A2 v2: dataOd far in future (>today+12mo) with no dataDo → likely "date of expiry"
  // parsed into the wrong field. Move to dataDo.
  const now = new Date();
  const future12m = new Date(now);
  future12m.setMonth(future12m.getMonth() + 12);
  if (result.dataOd && !result.dataDo) {
    const odDate = new Date(result.dataOd);
    if (odDate > future12m) {
      result.dataDo = result.dataOd;
      result.dataOd = undefined;
      result.lowConfidence = true;
    }
  }
}

/**
 * Sanitize firma field: strip NIP, REGON, KRS, addresses, sentencja fragments.
 */
function sanitizeFirma(result: ParsedDocumentData): void {
  if (!result.firma) return;
  // Remove NIP / REGON / KRS with values
  result.firma = result.firma
    .replace(/\s*(?:Nr\s+)?NIP[:\s]*[\d-]+/gi, "")
    .replace(/\s*(?:Numer\s+)?REGON[:\s]*[\d-]+/gi, "")
    .replace(/\s*KRS[:\s]*[\d-]+/gi, "")
    .replace(/\s*(?:ul\.|al\.|pl\.)\s+[^\n,;]{3,60}(?:,\s*\d{2}-\d{3}\s+[A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]+)?/gi, "")
    .trim();
  // If firma contains sentencja keywords, it's a parsing error
  if (/udzielam\b|zezwala\s+si[ęe]|orzekam\b|ur\.\s+\d|ob\.\s+[A-Z]/i.test(result.firma)) {
    result.firma = undefined;
    result.lowConfidence = true;
  }
  // If firma is now empty or too short
  if (result.firma && result.firma.length < 3) {
    result.firma = undefined;
  }
}

/**
 * Sanitize passport number: move residence card numbers to nrKartyPobytu,
 * reject Polish ID card numbers.
 * Also: if nrPaszportu came from "Numer dokumentu podróży" regex, move to nrDokumentuPodrozy.
 */
/** @internal Exported for testing. */
export function sanitizePassportNumber(result: ParsedDocumentData): void {
  if (!result.nrPaszportu) return;
  const nr = result.nrPaszportu.trim();
  // 2 letters + 7 digits starting with R = residence card (RP, RS, RR, RT, RN)
  if (/^(RP|RS|RR|RT|RN)\d{7}$/.test(nr)) {
    result.nrKartyPobytu = nr;
    result.nrPaszportu = undefined;
    return;
  }
  // 2 letters + 7 digits starting with G = travel document (GK, etc.)
  if (/^G[A-Z]\d{7}$/.test(nr)) {
    result.nrDokumentuPodrozy = nr;
    result.nrPaszportu = undefined;
    return;
  }
  // 3 letters + 6 digits = Polish ID card — not a foreign document
  if (/^[A-Z]{3}\d{6}$/.test(nr)) {
    result.nrPaszportu = undefined;
  }
}

/**
 * Reject junk document numbers: too short (<5 chars) or pure numeric too short (<8 digits).
 * "069" is a known OCR artifact from page numbers or barcode fragments.
 */
function sanitizeDocumentNumber(result: ParsedDocumentData): void {
  const isJunk = (val: string | undefined): boolean => {
    if (!val) return false;
    const trimmed = val.trim();
    if (trimmed.length < 5) return true;
    if (/^\d+$/.test(trimmed) && trimmed.length < 8) return true;
    return false;
  };
  if (isJunk(result.nrDecyzji)) result.nrDecyzji = undefined;
  if (isJunk(result.nrOswiadczenia)) result.nrOswiadczenia = undefined;
  if (isJunk(result.nrPaszportu)) result.nrPaszportu = undefined;
}

/**
 * Extract embedded JPEG images from PDF binary data.
 * Handles both raw DCTDecode streams (JPEG markers visible) and
 * FlateDecode+DCTDecode streams (JPEG compressed inside zlib — common in Word-generated PDFs).
 * Returns the largest images found (likely the page scans).
 */
async function extractJpegsFromPdf(buffer: ArrayBuffer): Promise<Buffer[]> {
  const zlib = await import("zlib");
  const data = Buffer.from(buffer);
  const jpegs: Buffer[] = [];
  const SOI = Buffer.from([0xFF, 0xD8]); // JPEG Start of Image
  const EOI = Buffer.from([0xFF, 0xD9]); // JPEG End of Image
  const MIN_SIZE = 10 * 1024; // 10 KB — skip thumbnails

  // We'll validate all candidates with sharp at the end
  const candidates: Buffer[] = [];

  // --- Pass 1: Find raw JPEG markers (DCTDecode-only streams) ---
  let searchFrom = 0;
  while (searchFrom < data.length - 2) {
    const soiIdx = data.indexOf(SOI, searchFrom);
    if (soiIdx === -1) break;

    const eoiIdx = data.indexOf(EOI, soiIdx + 2);
    if (eoiIdx === -1) break;

    const jpegEnd = eoiIdx + 2;
    if (jpegEnd - soiIdx > MIN_SIZE) {
      candidates.push(Buffer.from(data.subarray(soiIdx, jpegEnd)));
    }
    searchFrom = jpegEnd;
  }
  console.log(`[pdf-parser] Pass 1 (raw SOI/EOI): ${candidates.length} candidates`);

  // --- Pass 2: ALWAYS run — find FlateDecode-compressed streams and decompress ---
  // Handles [/FlateDecode /DCTDecode] chains (JPEG inside zlib, common in scanner PDFs).
  {
    console.log("[pdf-parser] Pass 2: trying FlateDecode stream decompression...");
    const streamMarker = Buffer.from("stream\n");
    const streamMarkerCRLF = Buffer.from("stream\r\n");
    const endstreamMarker = Buffer.from("\nendstream");
    const endstreamMarkerCR = Buffer.from("\r\nendstream");

    let pos = 0;
    let decompressAttempts = 0;
    let found = 0;
    while (pos < data.length && decompressAttempts < 50) {
      let streamStart = data.indexOf(streamMarkerCRLF, pos);
      let markerLen = streamMarkerCRLF.length;
      if (streamStart === -1) {
        streamStart = data.indexOf(streamMarker, pos);
        markerLen = streamMarker.length;
      }
      if (streamStart === -1) break;

      const dataStart = streamStart + markerLen;
      let streamEnd = data.indexOf(endstreamMarkerCR, dataStart);
      if (streamEnd === -1) streamEnd = data.indexOf(endstreamMarker, dataStart);
      if (streamEnd === -1) { pos = dataStart + 1; continue; }

      const streamData = data.subarray(dataStart, streamEnd);
      pos = streamEnd + 10;

      if (streamData.length < 5000) continue;

      // Check for zlib magic bytes
      if (streamData.length < 2 || streamData[0] !== 0x78) continue;
      if (![0x01, 0x5E, 0x9C, 0xDA].includes(streamData[1])) continue;

      decompressAttempts++;
      try {
        const decompressed = zlib.inflateSync(streamData);

        if (decompressed.length > MIN_SIZE &&
            decompressed[0] === 0xFF && decompressed[1] === 0xD8) {
          console.log(`[pdf-parser] Found FlateDecode JPEG: ${(decompressed.length / 1024).toFixed(0)} KB`);
          candidates.push(decompressed);
          found++;
        }
      } catch {
        // Not valid zlib — skip
      }
    }
    console.log(`[pdf-parser] Pass 2: ${decompressAttempts} streams tried, ${found} JPEGs found`);
  }

  // --- Validate all candidates with sharp (reject corrupt/unreadable images) ---
  console.log(`[pdf-parser] Validating ${candidates.length} JPEG candidates with sharp...`);
  try {
    const sharp = (await import("sharp")).default;
    for (const candidate of candidates) {
      try {
        const meta = await sharp(candidate).metadata();
        if (meta.width && meta.height && meta.width > 100 && meta.height > 100) {
          // Convert grayscale to RGB if needed (Claude API may reject grayscale JPEGs)
          let validBuf = candidate;
          if (meta.channels === 1 || (meta.space as string) === "grey" || (meta.space as string) === "b-w") {
            console.log(`[pdf-parser] Converting grayscale image (${meta.width}x${meta.height}) to RGB`);
            validBuf = await sharp(candidate).toColourspace("srgb").jpeg({ quality: 85 }).toBuffer();
          }
          jpegs.push(validBuf);
          console.log(`[pdf-parser] Validated JPEG: ${meta.width}x${meta.height} (${(validBuf.length / 1024).toFixed(0)} KB)`);
        }
      } catch {
        console.log(`[pdf-parser] Rejected invalid JPEG candidate (${(candidate.length / 1024).toFixed(0)} KB)`);
      }
    }
  } catch (sharpErr) {
    // sharp not available — fall back to using all candidates as-is
    console.warn(`[pdf-parser] sharp validation failed, using raw candidates: ${sharpErr}`);
    jpegs.push(...candidates);
  }

  // Sort by size descending — largest images are most likely page scans
  jpegs.sort((a, b) => b.length - a.length);

  // Return at most 4 largest (first pages usually have the key data)
  return jpegs.slice(0, 4);
}

/**
 * Parse salary string into structured data.
 * Recognizes patterns: "X zł brutto miesięcznie", "X PLN/h", "X zł za godzinę",
 * "wynagrodzenie nie niższe niż X zł", etc.
 */
function parseSalary(raw: string): ParsedSalary | undefined {
  if (!raw || raw.length < 2) return undefined;

  const norm = raw.replace(/\s+/g, " ").trim();

  // Extract numeric value — handle "4 806,00" or "31.40" or "4806"
  const numMatch = norm.match(/(\d[\d\s]*(?:[.,]\d{1,2})?)/);
  if (!numMatch) return undefined;

  const kwotaStr = numMatch[1].replace(/\s/g, "").replace(",", ".");
  const kwota = parseFloat(kwotaStr);
  if (isNaN(kwota) || kwota <= 0) return undefined;

  // Detect unit
  let jednostka: ParsedSalary["jednostka"] = "nieznana";
  if (/miesi[ęe]czn|\/\s*mies|miesiac|\/m\b/i.test(norm)) {
    jednostka = "miesiecznie";
  } else if (/godzin|\/\s*h\b|\/\s*godz|za\s+godzin/i.test(norm)) {
    jednostka = "godzinowo";
  }

  // Detect brutto/netto
  let bruttoNetto: ParsedSalary["bruttoNetto"] = "nieznane";
  if (/brutto/i.test(norm)) bruttoNetto = "brutto";
  else if (/netto/i.test(norm)) bruttoNetto = "netto";

  // Sanity check
  const podejrzana =
    (jednostka === "miesiecznie" && kwota < 1000) ||
    (jednostka === "godzinowo" && kwota < 20) ||
    (jednostka === "nieznana" && kwota < 20); // small unidentified number is likely an error

  return { kwota, jednostka, bruttoNetto, raw: norm, podejrzana };
}

/**
 * Format parsed salary for display.
 * E.g. "4 806 PLN brutto / mies." or "31,40 PLN/h brutto — ≈ 5 275 PLN/mies. przy pełnym etacie"
 */
export function formatSalary(s: ParsedSalary): string {
  const fmt = s.kwota.toLocaleString("pl-PL", { minimumFractionDigits: s.kwota % 1 !== 0 ? 2 : 0 });
  const bn = s.bruttoNetto === "nieznane" ? "" : ` ${s.bruttoNetto}`;

  if (s.jednostka === "godzinowo") {
    const monthly = Math.round(s.kwota * 168); // 168h = pełny etat
    const monthlyFmt = monthly.toLocaleString("pl-PL");
    return `${fmt} PLN/h${bn} — ≈ ${monthlyFmt} PLN/mies. przy pełnym etacie`;
  }
  if (s.jednostka === "miesiecznie") {
    return `${fmt} PLN${bn} / mies.`;
  }
  return `${fmt} PLN${bn}`;
}

/**
 * Deduplicate stanowisko — remove repeated phrases from concatenated text.
 * E.g. "z języka angielskiegoTwórca podcastów" stays as-is (different phrases),
 * but "Lektor z języka angielskiegoLektor z języka angielskiego" → "Lektor z języka angielskiego"
 */
function deduplicateStanowisko(s: string): string {
  const trimmed = s.trim();

  // First try exact dedup (already handled by `dedup`)
  const deduped = dedup(trimmed);
  if (deduped !== trimmed) return deduped;

  // Check for camelCase-style concatenation: "word1word2Word3" where a lowercase letter
  // is followed by an uppercase letter — this is a rendering artifact.
  // Split at camelCase boundaries and check for duplicate parts.
  const parts = trimmed.split(/(?<=[a-ząćęłńóśźż])(?=[A-ZĄĆĘŁŃÓŚŹŻ])/);
  if (parts.length === 2 && parts[0].toLowerCase() === parts[1].toLowerCase()) {
    return parts[0];
  }

  // Check for near-duplicate: if second half is a prefix of first half repeated
  if (parts.length === 2) {
    const [a, b] = parts;
    // If part b starts with part a (or vice versa), keep the longer one
    if (a.length > 3 && b.length > 3) {
      if (b.toLowerCase().startsWith(a.toLowerCase().substring(0, Math.min(a.length, 10)))) {
        // They share a prefix — likely duplicate
        return a.length >= b.length ? a : b;
      }
    }
  }

  return trimmed;
}

/**
 * Parse electronic decision from Urzędy Wojewódzkie with qualified signatures.
 * These PDFs have a text layer with structured content:
 * - Header: urząd, sygnatura, data
 * - Sentencja: "udzielam zezwolenia na pobyt czasowy i pracę..."
 * - Firma extracted from "w związku z wykonywaniem pracy dla: NAZWA"
 */
function parseElectronicDecision(normalized: string, result: ParsedDocumentData): void {
  // Extract firma from sentencja: "pracy dla: FIRMA" or "na rzecz podmiotu: FIRMA"
  // or "w związku z wykonywaniem pracy u: FIRMA" or "pracy dla podmiotu FIRMA"
  const firmaPatterns = [
    /(?:pracy\s+(?:dla|u|w)(?:\s+podmiotu)?|na\s+rzecz\s+podmiotu)\s*[:\s]+([A-ZĄĆĘŁŃÓŚŹŻ][^\n]{3,80}?)(?=\s*,?\s*(?:ul\.|al\.|pl\.|os\.|z\s+siedzib|NIP|KRS|REGON|$))/i,
    /wykonywani\w+\s+pracy\s+(?:dla|u|w)\s*:?\s*([A-ZĄĆĘŁŃÓŚŹŻ][^\n]{3,80}?)(?=\s*,?\s*(?:ul\.|al\.|pl\.|NIP))/i,
  ];
  for (const pat of firmaPatterns) {
    const m = normalized.match(pat);
    if (m && m[1].trim().length > 3) {
      result.firma = m[1].trim();
      break;
    }
  }

  // For electronic decisions, "data podpisu" can serve as dataOd
  // Look for "Podpisano elektronicznie dnia DD.MM.YYYY" or "Data podpisu: DD.MM.YYYY"
  if (!result.dataOd) {
    const signDatePatterns = [
      /podpisan\w+\s+elektroniczn\w+\s+(?:dnia\s+)?(\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{4})/i,
      /data\s+podpisu\s*:?\s*(\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{4})/i,
      /data\s+z[łl]o[żz]enia\s+podpisu\s*:?\s*(\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{4})/i,
    ];
    for (const pat of signDatePatterns) {
      const m = normalized.match(pat);
      if (m) {
        result.dataOd = parseDatePL(m[1]);
        result.dataOdSource = "data_podpisu";
        break;
      }
    }
  }

  // Decision type refinement: "pobyt czasowy i pracę" → KARTA_POBYTU with subtype
  // Check for "w związku z wykonywaniem pracy" — this means it's pobyt + praca (not generic)
  if (result.detectedType === "KARTA_POBYTU" || result.detectedType === "TRC_FDK" || result.detectedType?.startsWith("TRC_")) {
    const lower = normalized.toLowerCase();
    if (lower.includes("pobyt czasowy i prac") || lower.includes("zezwolenia na pobyt czasowy i prac")) {
      // This is "Karta pobytu (pobyt i praca)" — grants work right for specific employer
      // We keep detectedType as KARTA_POBYTU but enriching rodzajSprawy
      if (!result.rodzajUmowy && /umow[ęay]\s+o\s+prac[ęy]/i.test(normalized)) {
        result.rodzajUmowy = "umowa o pracę";
      }
    }
  }

  // Extract obywatelstwo from sentencja: "ob. Kanada" or "obywatel(ka) Kanady"
  if (!result.obywatelstwo) {
    const obSentMatch = normalized.match(/ob\.\s+([A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]+)/);
    if (obSentMatch) {
      const val = obSentMatch[1].trim();
      if (!/^(zezwoleni|pobyt|prac|decyzj|czasow|kart)/i.test(val) && val.length > 2) {
        result.obywatelstwo = val;
      }
    }
  }
}

/**
 * Parse zezwolenie na pracę (typ A/B/C) — different layout from oświadczenie.
 * Field values appear BEFORE the field label in parentheses.
 */
function parseZezwolenie(normalized: string, result: ParsedDocumentData): ParsedDocumentData {
  // --- B5: Nr zezwolenia typ A: "(typu A) nr 26031/2026" = NUMER ZEZWOLENIA (nie WRP) ---
  // Also: "nr dok 59055/2024" from "Identyfikator w systemie centralnym"
  const typNrMatch = normalized.match(/\(typu\s+[A-E]\)\s+nr\s+(\d+\/\d{4})/i);
  if (typNrMatch) result.nrDecyzji = typNrMatch[1].trim();
  // Fallback: "nr dok NNNNN/RRRR" from header
  if (!result.nrDecyzji) {
    const nrDokMatch = normalized.match(/nr\s+dok\s+(\d{3,6}\/\d{4})/i);
    if (nrDokMatch) result.nrDecyzji = nrDokMatch[1].trim();
  }
  // Standalone "nr NNNNN/RRRR" (permit number format)
  if (!result.nrDecyzji) {
    const standaloneNrMatch = normalized.match(/\bnr\s+(\d{3,6}\/\d{4})\b/i);
    if (standaloneNrMatch) result.nrDecyzji = standaloneNrMatch[1].trim();
  }

  // --- Sygnatura sprawy: WRP-... or WSC-... — ALWAYS goes to sygnaturaSprawy, not nrDecyzji ---
  const sygMatch = normalized.match(/([A-Z]{2,5}(?:[-.](?:[A-Z]+|[IVX]+))*[-.](?:\d+\.?)+\.\d{4})/);
  if (sygMatch) {
    const syg = sygMatch[1].trim();
    if (/^WRP/i.test(syg)) {
      // WRP is always sygnatura sprawy for work permits
      result.sygnaturaSprawy = syg;
    } else if (!result.nrDecyzji) {
      // Non-WRP sygnatury (WSC-... etc) go to nrDecyzji as fallback
      result.nrDecyzji = syg;
    } else {
      // We have a nrDecyzji already — store WSC etc. as sygnatura
      result.sygnaturaSprawy = syg;
    }
  }
  // Polish administrative signatures: WSC-II-P.6151.34116.2025, DL.WIPO.4100.8583.2024
  if (!result.nrDecyzji && !result.sygnaturaSprawy) {
    const adminSygMatch = normalized.match(/([A-Z]{2,5}[-][A-Z]{1,5}[-.][\w.-]+\.\d{4})/);
    if (adminSygMatch) {
      const syg = adminSygMatch[1].trim();
      if (/^WRP/i.test(syg)) {
        result.sygnaturaSprawy = syg;
      } else {
        result.nrDecyzji = syg;
      }
    }
  }
  // For non-work-permit decisions: try label-based patterns
  if (!result.nrDecyzji) {
    const nrDecMatch = normalized.match(/(?:nr\s+decyzji|numer\s+decyzji|znak\s+sprawy)[.:\s]+([A-Z0-9/.\-]+)/i);
    if (nrDecMatch) result.nrDecyzji = nrDecMatch[1].trim();
  }
  // Residence decision sygnatura: "nr sprawy: XXXX/2025" or "Decyzja nr ..."
  if (!result.nrDecyzji) {
    const decNrMatch = normalized.match(/(?:decyzja|decyzji)\s+nr\s*[.:\s]*([A-Z0-9/.\-]+)/i);
    if (decNrMatch) result.nrDecyzji = decNrMatch[1].trim();
  }

  // --- Urząd / Wojewoda: "WOJEWODA MAZOWIECKI", "Wojewoda Wielkopolski" ---
  if (!result.urzad) {
    const wojewodaMatch = normalized.match(/Wojewod[aąy]\s+([A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+)/i);
    if (wojewodaMatch) {
      result.urzad = `Wojewoda ${wojewodaMatch[1].charAt(0).toUpperCase() + wojewodaMatch[1].slice(1).toLowerCase()}`;
    }
  }
  if (!result.urzad) {
    const szefMatch = normalized.match(/Szef\s+Urz[ęe]du\s+do\s+Spraw\s+Cudzoziemc[óo]w/i);
    if (szefMatch) result.urzad = "Szef Urzędu do Spraw Cudzoziemców";
  }

  // --- Imię i nazwisko: "Pana/Pani DANIEL DOMINIC ABRAHAM -" or "Pana/Pani IMIE NAZWISKO" ---
  const panMatch = normalized.match(/Pana\/Pani\s+([A-ZĄĆĘŁŃÓŚŹŻ][A-ZĄĆĘŁŃÓŚŹŻ\s-]+?)(?:\s*-\s*|\s*\()/);
  if (panMatch) {
    const fullName = dedup(panMatch[1].trim().replace(/\s*-\s*$/, ""));
    const parts = fullName.split(/\s+/);
    if (parts.length >= 2) {
      result.nazwisko = titleCase(parts[parts.length - 1]);
      result.imie = titleCase(parts.slice(0, -1).join(" "));
    } else if (parts.length === 1) {
      result.nazwisko = titleCase(parts[0]);
    }
  }

  // Sentencja: "wniosku Pana IMIE NAZWISKO, ob." or "udzielam Panu IMIE NAZWISKO"
  // This catches the SUBJECT of the decision (strona), not the representative (pełnomocnik)
  if (!result.imie && !result.nazwisko) {
    const sentencjaMatch = normalized.match(/(?:wniosku|udzielam|udziela\s+si[ęe])\s+Pan[au]\s+([A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+)\s+([A-ZĄĆĘŁŃÓŚŹŻ][A-ZĄĆĘŁŃÓŚŹŻ]+)/);
    if (sentencjaMatch) {
      result.imie = titleCase(sentencjaMatch[1].trim());
      result.nazwisko = titleCase(sentencjaMatch[2].trim());
    }
  }
  if (!result.imie && !result.nazwisko) {
    const sentencjaMatchF = normalized.match(/(?:wniosku|udzielam|udziela\s+si[ęe])\s+Pani\s+([A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+)\s+([A-ZĄĆĘŁŃÓŚŹŻ][A-ZĄĆĘŁŃÓŚŹŻ]+)/);
    if (sentencjaMatchF) {
      result.imie = titleCase(sentencjaMatchF[1].trim());
      result.nazwisko = titleCase(sentencjaMatchF[2].trim());
    }
  }

  // Fallback for decyzja format: "Panu/Pani IMIE NAZWISKO" (without trailing dash/paren)
  // UWAGA: pomijamy sekcję "Otrzymują/Pełnomocnik" — tam są dane pełnomocnika, nie strony
  if (!result.imie && !result.nazwisko) {
    // Szukamy "Pana/Panu/Pani" ale NIE w kontekście "Pełnomocnik - Pani" ani "w imieniu Pana"
    const panuMatch = normalized.match(/(?<!Pe[łl]nomocnik\s*-?\s*)(?<!w\s+imieniu\s+)Pan[iau]\s+([A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+)\s+([A-ZĄĆĘŁŃÓŚŹŻ][A-ZĄĆĘŁŃÓŚŹŻ]+)/);
    if (panuMatch) {
      result.imie = titleCase(panuMatch[1].trim());
      result.nazwisko = titleCase(panuMatch[2].trim());
    }
  }

  // --- Obywatelstwo: "obywatela/obywatelki MalezjaMalezja" ---
  const obywMatch = normalized.match(/obywatela\/obywatelki\s+([A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]+)/i);
  if (obywMatch) result.obywatelstwo = dedup(obywMatch[1].trim());

  // Fallback for decyzja format: "Obywatelstwo Białoruś"
  if (!result.obywatelstwo) {
    const obywFallback = normalized.match(/[Oo]bywatelstwo\s+([A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż]+)/);
    if (obywFallback) {
      const val = obywFallback[1].trim();
      // Validate it's a country name, not a legal term
      if (!/^(zezwoleni|pobyt|prac|decyzj|czasow|kart)/i.test(val)) {
        result.obywatelstwo = val;
      }
    }
  }

  // --- Data urodzenia: "data urodzenia 25.04.1993 r." ---
  const dobMatch = normalized.match(/data\s+urodzenia\s+(\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{4})/i);
  if (dobMatch) result.dataUrodzenia = parseDatePL(dobMatch[1]);

  // --- Stanowisko: "na stanowisku / w charakterze VALUE (stanowisko...)" ---
  const stanMatch = normalized.match(/na\s+stanowisku\s*\/?\s*w\s+charakterze\s+(.+?)(?=\s*\(stanowisko)/i);
  if (stanMatch) result.stanowisko = dedup(stanMatch[1].trim());
  if (!result.stanowisko) {
    const stanFallback = normalized.match(/na\s+stanowisku\s*\/?\s*w\s+charakterze\s+(.+?)(?=\s*\()/i);
    if (stanFallback) result.stanowisko = dedup(stanFallback[1].trim());
  }
  // Fallback: "przedmiot dzieła:" z sentencji TRC
  if (!result.stanowisko) {
    const dzieloMatch = normalized.match(/przedmiot\s+dzie[łl]a\s*:\s*[„""]?(.+?)(?=["""]|\s*warto[śs][ćc]\s+dzie[łl]a|\s*Uzasadnienie)/i);
    if (dzieloMatch) {
      let val = dzieloMatch[1].replace(/\s+/g, " ").trim();
      if (val.length > 200) val = val.substring(0, 200) + "...";
      result.stanowisko = val;
    }
  }

  // --- Rodzaj umowy: "na podstawie Umowa o dzieło[dup] (rodzaj umowy..." ---
  // Search backwards from "(rodzaj umowy" to find "na podstawie VALUE"
  const rodzajUmowyIdx = normalized.indexOf("(rodzaj umowy");
  if (rodzajUmowyIdx > 0) {
    // Take up to 200 chars before "(rodzaj umowy"
    const before = normalized.substring(Math.max(0, rodzajUmowyIdx - 200), rodzajUmowyIdx);
    const umowaMatch = before.match(/na\s+podstawie\s+(.+?)$/i);
    if (umowaMatch) {
      result.rodzajUmowy = dedup(umowaMatch[1].trim());
    }
  }

  // --- Firma: "po rozpatrzeniu wniosku FIRMA, ul. ..." ---
  const firmaMatch = normalized.match(/po\s+rozpatrzeniu\s+wniosku\s+(.+?)(?=\s*,\s*(?:ul|al|pl|os)\.?\s)/i);
  if (firmaMatch) result.firma = dedup(firmaMatch[1].trim());

  // --- Wynagrodzenie: "wynagrodzeniem brutto nie niższym niż: 4 666,00 PLN/miesięcznie" ---
  const wynMatch = normalized.match(/wynagrodzeni\w+[^:]*:\s*([0-9][0-9\s,.]*(?:PLN|z[łl])?(?:\s*\/?\s*(?:miesi[ęe]cznie|brutto|netto|godzin[ęe]))*)/i);
  if (wynMatch) {
    const cleaned = dedup(wynMatch[1].replace(/\s+/g, " ").trim());
    if (cleaned.length > 2) result.wynagrodzenie = cleaned;
  }

  // --- Wynagrodzenie fallback for decyzja format: "12272,58 zł brutto miesięcznie" ---
  if (!result.wynagrodzenie) {
    const wynFallback = normalized.match(/(\d[\d\s,.]+)\s*(?:PLN|z[łl])\s*(?:brutto|netto)?(?:\s*miesi[ęe]cznie)?/i);
    if (wynFallback) {
      const cleaned = wynFallback[0].replace(/\s+/g, " ").trim();
      if (cleaned.length > 3) result.wynagrodzenie = cleaned;
    }
  }

  // --- Daty: "ważne od 01.11.2025 r. do 31.10.2026 r." ---
  extractDateRange(normalized, result);

  // Fallback for decyzja: "do dnia DD.MM.YYYY" without a matching "od"
  if (!result.dataDo) {
    const doDniaMatch = normalized.match(/do\s+dnia\s+(\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{4})/i);
    if (doDniaMatch) result.dataDo = parseDatePL(doDniaMatch[1]);
  }
  // For decisions, dataOd can be the decision date: "Warszawa, DD MONTH YYYY"
  if (!result.dataOd) {
    const decDateMatch = normalized.match(/Warszawa,?\s+(?:dnia\s+)?(\d{1,2}\s+\w+\s+\d{4})/i);
    if (decDateMatch) result.dataOd = parseDatePL(decDateMatch[1]);
  }

  // --- Paszport — min 5 chars to avoid junk like "069" ---
  const paszMatch = normalized.match(/(?:[Ss]eria\s+i\s+numer|[Nn]umer\s+dokumentu\s+podr[óo][żz]y|paszport(?:u)?)[:\s]+([A-Z0-9]{5,})/);
  if (paszMatch) result.nrPaszportu = paszMatch[1].trim();

  // --- Fallback: extractPersonalData for fields not found by zezwolenie-specific patterns ---
  if (!result.imie || !result.nazwisko) {
    extractPersonalData(normalized, result);
  }

  // --- Electronic decision parsing (UW with qualified signature) ---
  if (result.detectedType === "KARTA_POBYTU" || result.detectedType === "BLUE_CARD") {
    parseElectronicDecision(normalized, result);
  }

  // Ensure no oświadczenie fields leak
  result.nrOswiadczenia = undefined;

  // Deduplicate stanowisko
  if (result.stanowisko) {
    result.stanowisko = deduplicateStanowisko(result.stanowisko);
  }

  // Clean up wynagrodzenie — remove trailing section numbers and dots
  if (result.wynagrodzenie) {
    result.wynagrodzenie = result.wynagrodzenie.replace(/\s+\d+\.\s*$/, "").trim();
    result.wynagrodzenie = result.wynagrodzenie.replace(/\.\s*$/, "").trim();
  }

  // Parse salary into structured form
  if (result.wynagrodzenie) {
    result.parsedSalary = parseSalary(result.wynagrodzenie);
  }

  // A3: Decyzje Wojewody Wielkopolskiego — brak daty początkowej
  if (/[Ww]ojewod(?:a|y)\s+[Ww]ielkopolski/i.test(normalized) && !result.dataOd) {
    result.dataOdManualFlag = true;
  }

  // B2: Reject junk document numbers (<5 chars or pure numeric <8 digits)
  sanitizeDocumentNumber(result);

  return result;
}

/**
 * OCR fallback using Claude API for scanned PDFs (no text layer).
 * Requires ANTHROPIC_API_KEY environment variable.
 */
/** OCR error details for caller to distinguish "no key" from "API error" */
export type OcrError = { type: "no_key" } | { type: "api_error"; message: string; retryable?: boolean } | null;
let lastOcrError: OcrError = null;
export function getLastOcrError(): OcrError { return lastOcrError; }

/**
 * Structured OCR extraction using Claude Vision/PDF API.
 * Instead of transcribing text and then parsing with regex,
 * ask Claude to directly extract structured fields.
 */
export async function ocrExtractStructured(
  buffer: ArrayBuffer,
  mediaType: "application/pdf" | "image/jpeg" | "image/png",
  filename?: string
): Promise<ParsedDocumentData | null> {
  lastOcrError = null;
  const apiKey = process.env.ANTHROPIC_API_KEY;

  if (!apiKey) {
    lastOcrError = { type: "no_key" };
    return null;
  }

  const fileSizeMB = buffer.byteLength / 1024 / 1024;
  console.log(`[pdf-parser] OCR structured extraction: ${fileSizeMB.toFixed(2)} MB, type=${mediaType}`);

  if (buffer.byteLength > 25 * 1024 * 1024) {
    lastOcrError = { type: "api_error", message: `File too large: ${fileSizeMB.toFixed(1)} MB (max 25 MB)` };
    return null;
  }

  const base64 = Buffer.from(buffer).toString("base64");

  // PDF beta (pdfs-2024-09-25) requires Sonnet — Haiku doesn't support it reliably.
  // Use Haiku only for image OCR (non-PDF), Sonnet for everything else.
  const isPdf = mediaType === "application/pdf";
  const useHaiku = !isPdf && buffer.byteLength > 2 * 1024 * 1024; // Haiku only for large images
  const model = useHaiku ? "claude-haiku-4-5-20251001" : "claude-sonnet-4-6";
  console.log(`[pdf-parser] Using model: ${model} (file ${fileSizeMB.toFixed(1)} MB, pdf=${isPdf}, haiku=${useHaiku})`);

  const extractionPrompt = `Ten obraz to strona polskiego dokumentu imigracyjnego (decyzja pobytowa, zezwolenie na prace, oswiadczenie o powierzeniu pracy, wiza lub karta pobytu). Obraz moze byc OBROCONY — odczytaj tekst niezaleznie od orientacji.

ZADANIE: Wyciagnij dane i zwroc TYLKO JSON (bez komentarzy, bez markdown):

{"detectedType":"TRC_FDK","imie":"...","nazwisko":"...","dataUrodzenia":"YYYY-MM-DD","obywatelstwo":"kraj","nrPaszportu":"...","dataOd":"YYYY-MM-DD","dataDo":"YYYY-MM-DD","stanowisko":"...","rodzajUmowy":"...","firma":"...","nrDecyzji":"...","nrOswiadczenia":"...","wynagrodzenie":"...","urzad":"..."}

KRYTYCZNE ZASADY DLA DECYZJI POBYTOWYCH (dokumenty z naglowkiem urzedu/wojewody):
0. DANE OSOBOWE: Decyzja ma STRONE (cudzoziemca) i moze miec PELNOMOCNIKA (reprezentanta). imie, nazwisko, dataUrodzenia, obywatelstwo, nrPaszportu = ZAWSZE dane STRONY (cudzoziemca), NIGDY pelnomocnika. Strona jest wymieniona w sentencji ("udzielam Panu/Pani IMIE NAZWISKO, ur. ..."). Pelnomocnik pojawia sie w naglowku lub w pouczeniu ("pelnomocnik: ...", "doreczono pelnomocnikowi"). IGNORUJ dane pelnomocnika.
1. Dokument ma 3 czesci: NAGLOWEK (sygnatura, data, organ) → SENTENCJA (od "postanawiam"/"udzielam"/"orzekam" do "UZASADNIENIE") → UZASADNIENIE + POUCZENIE.
2. WSZYSTKIE pola merytoryczne bierz WYLACZNIE z SENTENCJI. W uzasadnieniu sa kwoty, daty i nazwy z INNYCH decyzji — IGNORUJ JE.
3. dataOd = data z naglowka: "Warszawa, dnia DD.MM.RRRR r." lub "dnia DD.MM.RRRR"
4. dataDo = z sentencji: "do dnia DD.MM.RRRR" lub "z terminem waznosci do dnia DD.MM.RRRR"
5. wynagrodzenie = TYLKO z sentencji: "za wynagrodzeniem nie nizszym niz KWOTA zl brutto". Przyklad: "18 333,33 zl brutto miesiecznie" → "18 333,33 PLN brutto". NIGDY nie bierz kwot z uzasadnienia (4300, 4500, 776 zl itp. to progi/minima — nie wynagrodzenie pracownika).
6. firma = z sentencji: "na rzecz podmiotu NAZWA FIRMY Sp. z o.o., ul. Adres". Podaj PELNA nazwe: "HYLAND POLAND Sp. z o.o.", NIE samo "Sp. z o.o.".
7. nrDecyzji = sygnatura z naglowka (pod nazwa organu). Formaty: "DL.WIPO.4100.8583.2024", "WSC-II-P.6151.34116.2025". Zachowaj CALY numer z prefiksem.
8. detectedType dla decyzji pobytowych — czytaj CEL pobytu z sentencji:
   - "wysokie kwalifikacje" lub art. 127 → TRC_BLUE_CARD
   - "w celu kształcenia się na studiach" → TRC_STUDIA
   - "połączenie z rodziną" / "członek rodziny" → TRC_POBYT_Z_CUDZ
   - "względy humanitarne" → TRC_HUMANITARNE
   - "małżonek obywatela polskiego" → TRC_MALZONEK_PL
   - "działalność gospodarcza" → TRC_DZIALALNOSC
   - "absolwent polskiej uczelni" lub art. 186 ust. 1 pkt 6 → TRC_ABSOLWENT
   - "w związku z wykonywaniem pracy na rzecz:" → TRC_FDK
   - "pobyt stały" lub art. 195/201 → OD_POBYT_STALY (dataDo = null)
   - "rezydent długoterminowy" lub art. 211/218 → OD_REZYDENT_UE (dataDo = null)
   - "status uchodźcy" → OD_UCHODZCA (dataDo = null)
   - "ochrona uzupełniająca" → OD_OCHRONA_UZUP (dataDo = null)
   - "zezwolenie na pracę" (bez "na pobyt") → ZEZWOLENIE_A
   Jesli nie pasuje zaden cel → detectedType = null (NIE wybieraj TRC_FDK domyslnie — dokument trafi do weryfikacji recznej).
   DLA KART POBYTU (skan plastikowej karty, nr RS/RR):
   - Karta z napisem "poprzednio posiadacz ochrony czasowej" lub CUKR → POBYT_CUKR
   - Karta z art. 50 TUE, "Umowa Wystapienia", GBR → OD_UK_WYSTAPIENIE
   - Karta/zaswiadczenie o rejestracji pobytu obywatela UE/EOG → OD_UE (dataDo = null jesli brak)
   - Inna karta pobytu → KARTA_POBYTU
   DLA POWIADOMIEN UA (PSZ-PPWPU, "powiadomienie o powierzeniu pracy"):
   - detectedType = POWIADOMIENIE_UA
   - stanowisko = z pola "zawod" lub "stanowisko / rodzaj pracy" lub "nazwa zawodu / kod zawodu" (np. "Pozostali tworcy i artysci gdzie indziej niesklasyfikowani"). NIGDY z pola "przedmiot umowy / dziela". Jesli pole zawodu puste → null.
   - firma = podmiot powierzajacy prace (z naglowka lub sekcji "dane podmiotu")
   - rodzajUmowy = "umowa o dzielo", "umowa zlecenie", "umowa o prace" z formularza
   - wynagrodzenie = kwota + jednostka z formularza, np. "3500 zl brutto", "25 zl/h", "2000 zl za calosc dziela". Jesli brak → null.
   STANOWISKO NIGDY NIE JEST OPISEM CZYNNOSCI: jesli wartosc zaczyna sie od "Stworzenie", "Wykonanie", "Opracowanie", "Przyjmuje", "Realizacja", "Przygotowanie", "Prowadzenie" lub innego rzeczownika odczasownikowego — to jest PRZEDMIOT DZIELA, nie stanowisko. Zwroc null.
   STANOWISKO ZAWSZE W MIANOWNIKU: jesli decyzja uzywa odmiany (np. "na stanowisku specjalisty"), podaj forme podstawowa ("Specjalista"). Np. "kierowcy" → "Kierowca", "ksiegowej" → "Ksiegowa".
9. obywatelstwo: TYLKO nazwa kraju (np. "Bialorus"), bez dodatkowych slow.
10. urzad = organ wydajacy decyzje z naglowka: "WOJEWODA MAZOWIECKI" → "Wojewoda Mazowiecki", "Szef Urzedu do Spraw Cudzoziemcow". Dla oswiadczen i powiadomien UA = null.

DLA OSWIADCZEN (formularze PSZ-OPWP, "Oswiadczenie podmiotu o powierzeniu pracy"):
- detectedType = OSWIADCZENIE
- nrOswiadczenia = numer wpisu (PZC.4390.XXXXX.XX.RRRR)
- wynagrodzenie = kwota z pola stawki/wynagrodzenia brutto w sekcji warunkow pracy

Pola, ktorych nie mozesz znalezc = null.`;

  try {
    const Anthropic = (await import("@anthropic-ai/sdk")).default;
    const client = new Anthropic({ apiKey });

    const contentBlock = isPdf
      ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: base64 } }
      : { type: "image" as const, source: { type: "base64" as const, media_type: mediaType as "image/jpeg" | "image/png", data: base64 } };

    // Retry with exponential backoff for transient errors (429, 500, 503, credit balance)
    const MAX_RETRIES = 3;
    const RETRY_DELAYS = [2000, 5000, 15000]; // ms
    let response;
    let lastError: unknown = null;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        if (isPdf) {
          response = await client.beta.messages.create({
            model,
            max_tokens: 2048,
            betas: ["pdfs-2024-09-25"],
            messages: [{ role: "user", content: [contentBlock, { type: "text", text: extractionPrompt }] }],
          });
        } else {
          response = await client.messages.create({
            model,
            max_tokens: 2048,
            messages: [{ role: "user", content: [contentBlock, { type: "text", text: extractionPrompt }] }],
          });
        }
        break; // success
      } catch (retryErr: unknown) {
        lastError = retryErr;
        const errMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
        const statusMatch = errMsg.match(/status[:\s]*(\d{3})/i);
        const httpStatus = statusMatch ? parseInt(statusMatch[1], 10) : 0;
        const isRetryable = httpStatus === 429 || httpStatus === 500 || httpStatus === 503
          || /rate.limit|overloaded|credit.balance|too.low/i.test(errMsg);

        if (isRetryable && attempt < MAX_RETRIES) {
          const delay = RETRY_DELAYS[attempt] ?? 15000;
          console.warn(`[pdf-parser] OCR attempt ${attempt + 1} failed (${errMsg}). Retrying in ${delay}ms...`);
          await new Promise((r) => setTimeout(r, delay));
          continue;
        }
        // Non-retryable or max retries exceeded — propagate
        throw retryErr;
      }
    }

    if (!response) {
      throw lastError ?? new Error("OCR failed after retries");
    }

    const textBlocks = response.content.filter((b: { type: string }) => b.type === "text");
    const fullText = textBlocks.map((b: { type: string; text?: string }) => b.text ?? "").join("\n").trim();

    console.log(`[pdf-parser] OCR structured response (${fullText.length} chars): ${fullText.substring(0, 300)}`);

    // Parse JSON from response (may be wrapped in ```json ... ```)
    let jsonStr = fullText;
    const jsonMatch = fullText.match(/\{[\s\S]*\}/);
    if (jsonMatch) jsonStr = jsonMatch[0];

    try {
      const data = JSON.parse(jsonStr);
      const result: ParsedDocumentData = {};

      if (data.detectedType && typeof data.detectedType === "string") {
        result.detectedType = data.detectedType;
      }
      if (data.imie && typeof data.imie === "string") result.imie = data.imie.trim();
      if (data.nazwisko && typeof data.nazwisko === "string") result.nazwisko = data.nazwisko.trim();
      if (data.dataUrodzenia && /^\d{4}-\d{2}-\d{2}$/.test(data.dataUrodzenia)) result.dataUrodzenia = data.dataUrodzenia;
      if (data.obywatelstwo && typeof data.obywatelstwo === "string") {
        // Clean citizenship — only country name
        let cit = data.obywatelstwo.trim();
        cit = cit.replace(/\s+(zezwolenie|pobyt|prac|decyzj|czasow|kart|na|do|dnia|terytorium).*$/i, "").trim();
        if (cit.length > 1) result.obywatelstwo = cit;
      }
      if (data.nrPaszportu && typeof data.nrPaszportu === "string") result.nrPaszportu = data.nrPaszportu.trim();
      if (data.dataOd && /^\d{4}-\d{2}-\d{2}$/.test(data.dataOd)) result.dataOd = data.dataOd;
      if (data.dataDo && /^\d{4}-\d{2}-\d{2}$/.test(data.dataDo)) result.dataDo = data.dataDo;
      if (data.stanowisko && typeof data.stanowisko === "string") result.stanowisko = data.stanowisko.trim();
      if (data.przedmiotDziela && typeof data.przedmiotDziela === "string") result.przedmiotDziela = data.przedmiotDziela.trim();
      if (data.rodzajUmowy && typeof data.rodzajUmowy === "string") result.rodzajUmowy = data.rodzajUmowy.trim();
      if (data.firma && typeof data.firma === "string") result.firma = data.firma.trim();
      if (data.nrDecyzji && typeof data.nrDecyzji === "string") result.nrDecyzji = data.nrDecyzji.trim();
      if (data.nrOswiadczenia && typeof data.nrOswiadczenia === "string") result.nrOswiadczenia = data.nrOswiadczenia.trim();
      if (data.urzad && typeof data.urzad === "string") result.urzad = data.urzad.trim();
      if (data.wynagrodzenie && typeof data.wynagrodzenie === "string") {
        let wyn = data.wynagrodzenie.trim();
        wyn = wyn.replace(/\s+\d+\.\s*$/, "").replace(/\.\s*$/, "").trim();
        if (wyn.length > 2) result.wynagrodzenie = wyn;
      }

      // Deduplicate stanowisko
      if (result.stanowisko) result.stanowisko = deduplicateStanowisko(result.stanowisko);

      // Parse salary
      if (result.wynagrodzenie) result.parsedSalary = parseSalary(result.wynagrodzenie);

      // Validate and sanitize
      sanitizeDates(result);
      sanitizeFirma(result);
      sanitizePassportNumber(result);

      const hasAnyData = result.dataOd || result.dataDo || result.nazwisko || result.imie
        || result.stanowisko || result.nrPaszportu || result.nrDecyzji || result.wynagrodzenie;

      return hasAnyData ? result : null;
    } catch (parseErr) {
      console.error(`[pdf-parser] Failed to parse OCR JSON: ${parseErr}`);
      // Fallback: return the raw text for regex parsing
      console.log("[pdf-parser] Falling back to regex parsing of OCR text");
      const result = parseOswiadczenieText(fullText, filename);
      const hasAnyData = result.dataOd || result.dataDo || result.nazwisko || result.imie
        || result.rodzajPracy || result.rodzajUmowy || result.nrPaszportu
        || result.nrDecyzji || result.stanowisko || result.wynagrodzenie;
      return hasAnyData ? result : null;
    }

  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error(`[pdf-parser] OCR structured extraction error (after retries): ${errMsg}`);
    const isRetryable = /rate.limit|overloaded|credit.balance|too.low|429|500|503/i.test(errMsg);
    lastOcrError = { type: "api_error", message: errMsg, retryable: isRetryable };
    return null;
  }
}

/**
 * @deprecated Use ocrExtractStructured() instead. Kept for backward compatibility.
 * OCR for image files (JPG, PNG) using Claude Vision API.
 */
export async function ocrImageWithClaude(buffer: ArrayBuffer, fileType: string): Promise<string | null> {
  lastOcrError = null;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    lastOcrError = { type: "no_key" };
    return null;
  }

  const fileSizeBytes = buffer.byteLength;
  if (fileSizeBytes > 20 * 1024 * 1024) {
    lastOcrError = { type: "api_error", message: `Image too large: ${(fileSizeBytes / 1024 / 1024).toFixed(2)} MB` };
    return null;
  }

  const base64 = Buffer.from(buffer).toString("base64");
  const mediaType = fileType === "png" ? "image/png" : "image/jpeg";

  try {
    const Anthropic = (await import("@anthropic-ai/sdk")).default;
    const client = new Anthropic({ apiKey });

    const response = await client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 4096,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: {
                type: "base64",
                media_type: mediaType,
                data: base64,
              },
            },
            {
              type: "text",
              text: "Przepisz doslownie caly tekst z tego dokumentu. Zachowaj oryginalne sformulowania i kolejnosc. Zwroc tylko tekst, bez zadnych komentarzy ani naglowkow.",
            },
          ],
        },
      ],
    });

    const textBlocks = response.content.filter((b: { type: string }) => b.type === "text");
    const fullText = textBlocks.map((b: { type: string; text?: string }) => b.text ?? "").join("\n");

    if (fullText.length > 20) return fullText;

    lastOcrError = { type: "api_error", message: `OCR returned only ${fullText.length} chars` };
    return null;
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err);
    lastOcrError = { type: "api_error", message: errMsg };
    return null;
  }
}

/** @deprecated Use ocrExtractStructured() instead. Kept for backward compatibility. */
async function ocrWithClaude(buffer: ArrayBuffer): Promise<string | null> {
  lastOcrError = null;
  const apiKey = process.env.ANTHROPIC_API_KEY;

  console.log(`[pdf-parser] OCR: ANTHROPIC_API_KEY present=${!!apiKey}, length=${apiKey?.length ?? 0}`);

  if (!apiKey) {
    console.warn("[pdf-parser] ANTHROPIC_API_KEY not set");
    lastOcrError = { type: "no_key" };
    return null;
  }

  const fileSizeBytes = buffer.byteLength;
  const fileSizeMB = (fileSizeBytes / 1024 / 1024).toFixed(2);
  console.log(`[pdf-parser] PDF size: ${fileSizeMB} MB (${fileSizeBytes} bytes)`);

  if (fileSizeBytes > 25 * 1024 * 1024) {
    const msg = `PDF too large: ${fileSizeMB} MB (max ~25 MB for base64 encoding)`;
    console.warn(`[pdf-parser] ${msg}`);
    lastOcrError = { type: "api_error", message: msg };
    return null;
  }

  const base64 = Buffer.from(buffer).toString("base64");
  console.log(`[pdf-parser] Base64 size: ${(base64.length / 1024 / 1024).toFixed(2)} MB`);

  try {
    const Anthropic = (await import("@anthropic-ai/sdk")).default;
    const client = new Anthropic({ apiKey });

    // Use claude-sonnet-4-6 (stable) with PDF beta
    const model = "claude-sonnet-4-6";
    console.log(`[pdf-parser] Calling API: model=${model}, beta=pdfs-2024-09-25`);

    const response = await client.beta.messages.create(
      {
        model,
        max_tokens: 4096,
        betas: ["pdfs-2024-09-25"],
        messages: [
          {
            role: "user",
            content: [
              {
                type: "document",
                source: {
                  type: "base64",
                  media_type: "application/pdf",
                  data: base64,
                },
              },
              {
                type: "text",
                text: "Przepisz doslownie caly tekst z tego dokumentu PDF. Zachowaj oryginalne sformulowania i kolejnosc. Zwroc tylko tekst, bez zadnych komentarzy ani naglowkow.",
              },
            ],
          },
        ],
      }
    );

    console.log(`[pdf-parser] API response received: id=${response.id}, stop_reason=${response.stop_reason}, usage=${JSON.stringify(response.usage)}`);
    console.log(`[pdf-parser] Content blocks: ${response.content.length}, types: ${response.content.map((b: { type: string }) => b.type).join(",")}`);

    const textBlocks = response.content.filter((b: { type: string }) => b.type === "text");
    const fullText = textBlocks.map((b: { type: string; text?: string }) => b.text ?? "").join("\n");

    console.log(`[pdf-parser] Extracted text length: ${fullText.length} chars`);
    if (fullText.length > 0 && fullText.length <= 200) {
      console.log(`[pdf-parser] Full extracted text: "${fullText}"`);
    } else if (fullText.length > 200) {
      console.log(`[pdf-parser] First 200 chars: "${fullText.substring(0, 200)}..."`);
    }

    if (fullText.length > 20) {
      return fullText;
    }

    const msg = `OCR returned only ${fullText.length} chars`;
    console.warn(`[pdf-parser] ${msg}`);
    lastOcrError = { type: "api_error", message: msg };
    return null;

  } catch (err: unknown) {
    // Detailed error logging
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error(`[pdf-parser] OCR API error: ${errMsg}`);

    if (err && typeof err === "object") {
      if ("status" in err) console.error(`[pdf-parser] HTTP status: ${(err as { status: number }).status}`);
      if ("error" in err) console.error(`[pdf-parser] Error body: ${JSON.stringify((err as { error: unknown }).error)}`);
      if ("headers" in err) {
        const headers = (err as { headers: Record<string, string> }).headers;
        if (headers?.["x-request-id"]) console.error(`[pdf-parser] Request ID: ${headers["x-request-id"]}`);
      }
    }

    lastOcrError = { type: "api_error", message: errMsg };
    return null;
  }
}

/**
 * Parse PDF buffer and extract document data.
 * Supports oświadczenia, zezwolenia na pracę, and decyzje pobytowe.
 * @param ocrFallback - if true (default), attempt Claude OCR when no text layer detected.
 *   Set to false on upload (fast path) — user can trigger OCR explicitly via Scrape button.
 */
/**
 * Post-process OCR results: apply filename-based type overrides.
 * OCR model may not know about new types (POBYT_CUKR, OD_UK_WYSTAPIENIE, OD_UE).
 */
function applyFilenameOverrides(result: ParsedDocumentData, filename?: string): void {
  const fn = filename ?? "";
  // B7: CUKR detection from filename
  if (/cukr/i.test(fn) || /poprzednio[\s_]*posiadacz/i.test(fn)) {
    result.detectedType = "POBYT_CUKR";
    return;
  }
  // B8: UK Withdrawal from filename (KP_March, GBR)
  if (/march|gbr|withdrawal|wyst[aą]pieni/i.test(fn) && /kp[_\s.]|karta/i.test(fn)) {
    result.detectedType = "OD_UK_WYSTAPIENIE";
    return;
  }
  // B8: EU registration from filename (handles typo "rejetracja" too)
  if (/rejetr.*ue|rejestr.*ue|karta[\s_]*ue|bevz/i.test(fn)) {
    result.detectedType = "OD_UE";
    return;
  }
  // B8: EU citizen by nationality (France, Germany etc.) + card without decision
  if (result.obywatelstwo && /francja|niemcy|hiszpania|włochy|holandia|belgia|austria|szwecja|czechy|słowacja/i.test(result.obywatelstwo)
    && /karta|rejetr|rejestr/i.test(fn) && !/decyzj/i.test(fn)) {
    result.detectedType = "OD_UE";
    return;
  }
}

export async function parseOswiadczeniePdf(
  buffer: ArrayBuffer,
  { ocrFallback = true, filename }: { ocrFallback?: boolean; filename?: string } = {}
): Promise<ParsedDocumentData | null> {
  try {
    const pdfParse = (await import("pdf-parse")).default;
    const pdfData = await pdfParse(Buffer.from(buffer));
    let text = pdfData.text;

    // Check MEANINGFUL text length (non-whitespace chars), not raw length.
    // Scanned PDFs often produce whitespace-only text (e.g. 43 chars of spaces/newlines)
    // which passes a naive length check but contains no actual content.
    const meaningfulLength = (text ?? "").replace(/\s/g, "").length;

    // If no meaningful text extracted (scanned PDF), optionally try OCR extraction
    if (meaningfulLength < 20 && ocrFallback) {
      const sizeMB = buffer.byteLength / 1024 / 1024;
      console.log(`[pdf-parser] No text layer detected (${sizeMB.toFixed(1)} MB), attempting OCR...`);

      // Try 1: PDF beta OCR — sends full PDF to Claude, best quality (sees all pages at once)
      console.log("[pdf-parser] Try 1: PDF beta OCR (full document)...");
      const pdfBetaResult = await ocrExtractStructured(buffer, "application/pdf", filename);
      if (pdfBetaResult) {
        console.log("[pdf-parser] PDF beta OCR succeeded");
        applyFilenameOverrides(pdfBetaResult, filename);
        return pdfBetaResult;
      }
      console.log(`[pdf-parser] PDF beta OCR returned null. lastOcrError=${JSON.stringify(lastOcrError)}`);

      // Try 2: Extract JPEG images from PDF binary and process per-page with rotation
      // Fallback for PDFs where PDF beta fails (e.g. rotated images it can't read)
      console.log("[pdf-parser] Try 2: JPEG extraction + rotation...");
      const jpegs = await extractJpegsFromPdf(buffer);
      console.log(`[pdf-parser] Found ${jpegs.length} embedded JPEG images in PDF`);

      if (jpegs.length > 0) {
        // Process extracted JPEGs with rotation — this is the reliable path
        console.log("[pdf-parser] Using JPEG extraction + rotation path...");
        let bestResult: ParsedDocumentData | null = null;

        for (let i = 0; i < jpegs.length; i++) {
          const jpegBuf = jpegs[i];
          console.log(`[pdf-parser] Processing extracted JPEG ${i + 1}/${jpegs.length} (${(jpegBuf.length / 1024).toFixed(0)} KB)`);

          // Auto-rotate: detect landscape images and rotate to portrait
          // Phone photos taken horizontally produce landscape JPEGs that need 90° CW rotation
          let imageBuffer: Buffer = jpegBuf;
          try {
            const sharp = (await import("sharp")).default;
            const metadata = await sharp(jpegBuf).metadata();
            const w = metadata.width ?? 0;
            const h = metadata.height ?? 0;
            console.log(`[pdf-parser] JPEG ${i + 1} dimensions: ${w}x${h} (${w > h ? "LANDSCAPE - rotating" : "portrait"})`);

            if (w > h && w > 100) {
              // Landscape image — rotate 90° clockwise (most common for phone photos)
              imageBuffer = await sharp(jpegBuf).rotate(90).jpeg({ quality: 85 }).toBuffer();
              console.log(`[pdf-parser] Rotated JPEG ${i + 1}: ${imageBuffer.length / 1024 | 0} KB`);
            }
          } catch (rotErr) {
            console.warn(`[pdf-parser] Sharp rotation failed, using original: ${rotErr}`);
          }

          const imgResult = await ocrExtractStructured(
            new Uint8Array(imageBuffer).buffer as ArrayBuffer,
            "image/jpeg",
            filename
          );

          // If rotation didn't help, retry with 270° (opposite direction)
          if (!imgResult && imageBuffer !== jpegBuf) {
            console.log(`[pdf-parser] OCR failed on 90° rotation, trying 270°...`);
            try {
              const sharp = (await import("sharp")).default;
              const altBuffer = await sharp(jpegBuf).rotate(270).jpeg({ quality: 85 }).toBuffer();
              const altResult = await ocrExtractStructured(
                new Uint8Array(altBuffer).buffer as ArrayBuffer,
                "image/jpeg",
                filename
              );
              if (altResult) {
                if (!bestResult) { bestResult = altResult; } else {
                  if (!bestResult.imie && altResult.imie) bestResult.imie = altResult.imie;
                  if (!bestResult.nazwisko && altResult.nazwisko) bestResult.nazwisko = altResult.nazwisko;
                  if (!bestResult.dataOd && altResult.dataOd) bestResult.dataOd = altResult.dataOd;
                  if (!bestResult.dataDo && altResult.dataDo) bestResult.dataDo = altResult.dataDo;
                  if (!bestResult.detectedType && altResult.detectedType) bestResult.detectedType = altResult.detectedType;
                  if (!bestResult.firma && altResult.firma) bestResult.firma = altResult.firma;
                  if (!bestResult.stanowisko && altResult.stanowisko) bestResult.stanowisko = altResult.stanowisko;
                  if (!bestResult.wynagrodzenie && altResult.wynagrodzenie) bestResult.wynagrodzenie = altResult.wynagrodzenie;
                  if (!bestResult.nrDecyzji && altResult.nrDecyzji) bestResult.nrDecyzji = altResult.nrDecyzji;
                }
                if (bestResult.imie && bestResult.nazwisko && bestResult.dataDo && bestResult.detectedType) {
                  console.log("[pdf-parser] Got all essential fields after 270° rotation");
                  break;
                }
                continue;
              }
            } catch { /* ignore */ }
          }

          if (imgResult) {
            if (!bestResult) {
              bestResult = imgResult;
            } else {
              // Merge: fill in missing fields from subsequent pages
              if (!bestResult.imie && imgResult.imie) bestResult.imie = imgResult.imie;
              if (!bestResult.nazwisko && imgResult.nazwisko) bestResult.nazwisko = imgResult.nazwisko;
              if (!bestResult.dataOd && imgResult.dataOd) bestResult.dataOd = imgResult.dataOd;
              if (!bestResult.dataDo && imgResult.dataDo) bestResult.dataDo = imgResult.dataDo;
              if (!bestResult.obywatelstwo && imgResult.obywatelstwo) bestResult.obywatelstwo = imgResult.obywatelstwo;
              if (!bestResult.stanowisko && imgResult.stanowisko) bestResult.stanowisko = imgResult.stanowisko;
              if (!bestResult.firma && imgResult.firma) bestResult.firma = imgResult.firma;
              if (!bestResult.wynagrodzenie && imgResult.wynagrodzenie) bestResult.wynagrodzenie = imgResult.wynagrodzenie;
              if (!bestResult.nrDecyzji && imgResult.nrDecyzji) bestResult.nrDecyzji = imgResult.nrDecyzji;
              if (!bestResult.nrPaszportu && imgResult.nrPaszportu) bestResult.nrPaszportu = imgResult.nrPaszportu;
              if (!bestResult.dataUrodzenia && imgResult.dataUrodzenia) bestResult.dataUrodzenia = imgResult.dataUrodzenia;
              if (!bestResult.detectedType && imgResult.detectedType) bestResult.detectedType = imgResult.detectedType;
              if (!bestResult.rodzajUmowy && imgResult.rodzajUmowy) bestResult.rodzajUmowy = imgResult.rodzajUmowy;
            }

            // If we have the essential fields after processing this page, stop early
            if (bestResult.imie && bestResult.nazwisko && bestResult.dataDo && bestResult.detectedType) {
              console.log("[pdf-parser] Got all essential fields, stopping image processing");
              break;
            }
          }
        }

        if (bestResult) {
          applyFilenameOverrides(bestResult, filename);
          sanitizeDates(bestResult);
          return bestResult;
        }
        console.log("[pdf-parser] JPEG extraction path produced no results");
      }

      return null;
    }

    if (meaningfulLength < 20) return null;

    const result = parseOswiadczenieText(text, filename);

    // ODWOLANIE detection: return partial result so caller knows to skip employment base
    if (result.detectedType === "ODWOLANIE") {
      return result;
    }

    const hasAnyData = result.dataOd || result.dataDo || result.nazwisko || result.imie
      || result.rodzajPracy || result.rodzajUmowy || result.nrPaszportu
      || result.nrDecyzji || result.stanowisko || result.wynagrodzenie;

    return hasAnyData ? result : null;
  } catch (err) {
    console.error("[pdf-parser] Failed to parse PDF:", err);
    return null;
  }
}
