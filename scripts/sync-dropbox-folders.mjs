/**
 * Synchronizacja folderów klientów z kartotekami w GetPermit + scraping.
 *
 * Źródło: foldery z Dropboxa (uporządkowane wg Słownika nazw legalizacyjnych FDK).
 * Cel: wgranie brakujących plików do kartotek w GetPermit + "Zescrapuj dane".
 *
 * Usage:
 *   node scripts/sync-dropbox-folders.mjs --dry-run                       # Etap 1-3: raport
 *   node scripts/sync-dropbox-folders.mjs --dry-run --only "Dzboeva_Valerya"  # Test jednej osoby
 *   node scripts/sync-dropbox-folders.mjs --run --scrape                  # Etap 4: upload + scraping
 *   node scripts/sync-dropbox-folders.mjs --run --scrape --resume         # Wznowienie po przerwaniu
 *
 * Zasady:
 * - NIE tworzy nowych kartotek (brak kartoteki = raport).
 * - NIE nadpisuje istniejących plików (konflikt wersji = raport).
 * - NIE modyfikuje danych ręcznie — błędy scrapingu trafiają do raportu.
 * - Folder źródłowy traktowany jako read-only.
 */
import * as dns from "dns";
dns.setServers(["8.8.8.8", "1.1.1.1"]);

import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";
import { randomUUID } from "crypto";

const db = new PrismaClient();
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const BUCKET = "fdk-attachments";
const CHANGED_BY = "sync-dropbox-folders";

// ==================== CLI ARGS ====================

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const DO_RUN = args.includes("--run");
const DO_SCRAPE = args.includes("--scrape");
const DO_RESUME = args.includes("--resume");
const onlyIdx = args.indexOf("--only");
const ONLY_FOLDERS = onlyIdx >= 0 ? args[onlyIdx + 1].split(",").map((s) => s.trim()) : null;

const SOURCE_DIR = args.find((a) => !a.startsWith("--") && fs.existsSync(a))
  || "C:\\Users\\gstep\\FDK Dropbox\\Grzegorz Stępień\\Uporządkowane foldery do CRM legal\\Foldery uporządkowane";

const REPORT_MD = "raport-getpermit-sync.md";
const REPORT_CSV = "raport-getpermit-sync.csv";
const LOG_FILE = "log-getpermit-sync.csv";
const CHECKPOINT_FILE = "sync-checkpoint.json";

if (!DRY_RUN && !DO_RUN) {
  console.error("Podaj --dry-run (raport) lub --run (upload). Użyj --scrape aby uruchomić OCR.");
  process.exit(1);
}

// ==================== CONSTANTS ====================

/** Pliki systemowe/tymczasowe do pominięcia */
const SKIP_FILE_PATTERNS = [
  /^~\$/,
  /^\.DS_Store$/i,
  /^desktop\.ini$/i,
  /\.tmp$/i,
  /^\.dropbox/i,
  /^Thumbs\.db$/i,
  /^\._/,
  /draft/i,  // szkice — nie wgrywaj
];

/** Rozszerzenia importowalne */
const IMPORTABLE_EXTS = new Set(["pdf", "jpg", "jpeg", "png"]);

/** Podkatalogi do pominięcia przy zliczaniu (duplikaty, archiwum itp.) */
const DEDUP_SUBDIRS = new Set(["duplikaty"]);

/** Słownik nazw legalizacyjnych FDK — prefiksy plików */
const FDK_NAME_PREFIXES = [
  "Decyzja", "Decyzja-odmowa", "Decyzja-uchylenie", "Decyzja-umorzenie",
  "Karta-pobytu", "Paszport", "Wiza",
  "Zezwolenie-praca", "Oswiadczenie", "Powiadomienie-UA",
  "Stempel", "UPO", "Wniosek", "Wezwanie", "Pismo",
  "Dyplom", "Tlumaczenie", "Informacja-starosty",
  "Umowa", "RODO", "Pelnomocnictwo",
  "Oplata", "Formularz-zgloszenia", "Polityka-bezpieczenstwa",
  "ZPO", "Numer-PIO", "Status-MOS",
  "Zasw-zatrudnienie", "Ksiazka-pracy",
  "Zal1", "Zal2",
  "Dokument-podrozy",
  "Pismo_",
];

// ==================== HELPERS ====================

function isSkipFile(fileName) {
  return SKIP_FILE_PATTERNS.some((p) => p.test(fileName));
}

function getFileExt(fileName) {
  return path.extname(fileName).toLowerCase().replace(".", "");
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/** Parse date string "YYYY-MM-DD" to Date at UTC midnight (prevents timezone shift). */
function dateUTC(s) {
  if (!s) return null;
  const str = String(s).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return new Date(str + "T00:00:00Z");
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

function getTypPliku(ext) {
  return ext === "jpg" ? "jpeg" : ext;
}

function displayName(fileName) {
  return fileName.replace(/\.[^.]+$/, "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

/** Determine kategoria from subfolder path relative to person dir */
function getKategoria(relPath) {
  const lower = relPath.toLowerCase();
  if (/\btrc\b/i.test(lower)) return "trc";
  if (/\bwp\b/i.test(lower)) return "zezwolenie";
  if (/wsp[oó][lł]prac|umow|rodo/i.test(lower)) return "inne";
  if (/archiwum/i.test(lower)) return "archiwum";
  return "glowne";
}

/** Check if file name matches FDK naming convention */
function matchesFdkNaming(fileName) {
  const baseName = fileName.replace(/\.[^.]+$/, "");
  return FDK_NAME_PREFIXES.some((prefix) => baseName.startsWith(prefix));
}

// ==================== NAME MATCHING ====================

function normalizeNameTokens(name) {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[-_]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .sort();
}

function nameKey(tokens) {
  return tokens.join("|");
}

function parseFolderName(folderName) {
  let name = folderName.trim();
  // Remove parenthetical annotations
  name = name.replace(/\s*\([^)]*\)\s*/g, " ").trim();

  if (name.includes("_")) {
    const parts = name.split("_").filter(Boolean);
    return {
      nazwisko: parts[0],
      imie: parts.slice(1).join(" ") || null,
    };
  }
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return { nazwisko: parts[0], imie: null };
  }
  return {
    imie: parts.slice(0, -1).join(" "),
    nazwisko: parts[parts.length - 1],
  };
}

/** Cyrillic → Latin transliteration */
const CYR_MAP = {"а":"a","б":"b","в":"v","г":"g","д":"d","е":"e","ё":"yo","ж":"zh","з":"z","и":"i","й":"y","к":"k","л":"l","м":"m","н":"n","о":"o","п":"p","р":"r","с":"s","т":"t","у":"u","ф":"f","х":"kh","ц":"ts","ч":"ch","ш":"sh","щ":"shch","ъ":"","ы":"y","ь":"","э":"e","ю":"yu","я":"ya"};
function transliterateCyr(str) {
  return str.split("").map(c => { const l = c.toLowerCase(); return CYR_MAP[l] !== undefined ? CYR_MAP[l] : c; }).join("");
}

/** Junk name patterns — not a real person name */
const JUNK_NAME_RE = [
  /nazwisk\w*\s+nadawc/i, /imi[eę]\s+i?\s*nazwisk/i, /podpis\s+osoby/i,
  /pe[lł]nomocnik/i, /cudzoziemiec/i, /^republik/i, /federacj/i,
  /^nr\s+/i, /organ\s+wydaj/i, /\bPIO\b/i, /^I\s+Nazwisko/i,
  /^Pl\s+Pl$/i, /\bMp$/i, /^Poland$/i, /\bPaszport$/i,
  /\bNadawcy$/i, /^Numer\b/i, /^\d+$/,
  /^\d+\s+\w{1,4}$/i, /^\w{1,4}\s+\d+$/i,
];

/** Check if token is a Slavic patronymic (отчество) */
const PATRONYMIC_RE = /(?:ovich|ovna|evna|yevna|ievna|evich|ievich)$/i;
const PATRONYMIC_CYR_RE = /(?:ович|овна|евна|ьевна|евич|ьевич)$/;
function isPatronymic(t) {
  return PATRONYMIC_RE.test(t) || PATRONYMIC_CYR_RE.test(t);
}

/** Token-based name match with Cyrillic transliteration + patronymic stripping */
function namesMatchTokens(a, b) {
  // Transliterate Cyrillic before comparison
  const translitA = /[\u0400-\u04FF]/.test(a) ? transliterateCyr(a) : a;
  const translitB = /[\u0400-\u04FF]/.test(b) ? transliterateCyr(b) : b;
  const tokA = normalizeNameTokens(translitA).filter(t => !isPatronymic(t));
  const tokB = normalizeNameTokens(translitB).filter(t => !isPatronymic(t));
  if (tokA.length === 0 || tokB.length === 0) return true;
  let matchCount = 0;
  for (const ta of tokA) {
    for (const tb of tokB) {
      if (ta === tb || (ta.length >= 3 && tb.length >= 3 && (ta.startsWith(tb.substring(0, 3)) || tb.startsWith(ta.substring(0, 3))))) {
        matchCount++;
        break;
      }
    }
  }
  return matchCount > 0;
}

/** Check if extracted name is a junk/form label, not a person */
function isJunkExtractedName(name) {
  return JUNK_NAME_RE.some(p => p.test(name));
}

// ==================== FILE WALKING ====================

function walkDir(dir) {
  const results = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDir(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

// ==================== LOG ====================

function logCsv(logLine) {
  const header = "timestamp;osoba;plik;akcja;wynik;komunikat\n";
  if (!fs.existsSync(LOG_FILE)) {
    fs.writeFileSync(LOG_FILE, header, "utf-8");
  }
  const line = [
    new Date().toISOString(),
    logLine.osoba,
    logLine.plik,
    logLine.akcja,
    logLine.wynik,
    logLine.komunikat || "",
  ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";");
  fs.appendFileSync(LOG_FILE, line + "\n", "utf-8");
}

// ==================== SCRAPING (reused from import-dokumenty.mjs) ====================

function isJunkFieldValue(value) {
  if (!value || typeof value !== "string") return false;
  const v = value.trim();
  if (v.length === 0) return true;
  if (v.endsWith(":")) return true;
  if (/Imi[eę]\s*:|Nazwisko\s*:|rodzaj\s+pracy\s*:|podpis\s+osoby|Wnioskowana\s+liczba/i.test(v)) return true;
  const slashCount = (v.match(/\//g) ?? []).length;
  if (slashCount >= 2 && v.length > 40) return true;
  return false;
}

function parseTextBasic(text, filename) {
  const result = {};
  const sentencja = text.split(/UZASADNIENIE/i)[0];

  if (/odwo[łl]anie\s+od\s+decyzji|za[żz]alenie/i.test(sentencja)) {
    result.detectedType = "ODWOLANIE";
  } else if (/PSZ[\s-]*OPWP|PSZ[\s-]*ZOPP|PSZ[\s-]*OPPC|o[śs]wiadczenie\s+podmiotu\s+.*powierzeni/i.test(sentencja)) {
    result.detectedType = "OSWIADCZENIE";
  } else if (/powiadomi\w*\s+o\s+powierzeni|zg[lł]oszeni\w*\s+(?:o\s+)?powierzeni|powiadomienie\s+PUP/i.test(sentencja)) {
    result.detectedType = "ZGLOSZENIE_UA";
  } else if (/niebieska\s+karta|blue\s+card|wysoki(?:ch|e)\s+kwalifikacj|art\.?\s*127/i.test(sentencja)) {
    result.detectedType = "BLUE_CARD";
  } else if (/kart[aęy]\s+pobytu|zezwoleni[eao]\s+na\s+pobyt\s+czasow/i.test(sentencja)) {
    result.detectedType = "KARTA_POBYTU";
  } else if (/wiz[aęy]\s+(?:krajow|schengeno|typu|nr)|decyzj\w+\s+wizow/i.test(sentencja)) {
    result.detectedType = "WIZA";
  } else if (/zezwoleni[eao]\s+na\s+prac[ęe]/i.test(sentencja)) {
    result.detectedType = "ZEZWOLENIE_A";
  } else if (/status\s+uchod[źz]cy|ochron[ęay]\s+mi[ęe]dzynarodow/i.test(sentencja)) {
    result.detectedType = "STATUS_UCHODZCY";
  }

  // Nr oswiadczenia
  const nrOswMatch = sentencja.match(/(?:PZC|OP\.G)[.\s]*\d{4}[.\s]*\d+[.\s]*\w*[.\s]*\d{4}/);
  if (nrOswMatch) result.nrOswiadczenia = nrOswMatch[0].trim();

  // Nr decyzji
  const nrDecMatch = sentencja.match(/(?:DL\.WII?PO|DL\.WIIPO)[.\s]*\d{4}[.\s]*\d+[.\s/]*[\w]*/);
  if (nrDecMatch) result.nrDecyzji = nrDecMatch[0].trim();
  else {
    const wscMatch = sentencja.match(/WSC[\w-]*[.\s]*\d{4}[.\s]*\d+[.\s]*\d{4}/);
    if (wscMatch) result.nrDecyzji = wscMatch[0].trim();
  }

  // Dates
  const datePattern = /(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})/g;
  const allDates = [];
  let m;
  while ((m = datePattern.exec(sentencja)) !== null) {
    const d = parseInt(m[1], 10), mo = parseInt(m[2], 10), y = parseInt(m[3], 10);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 1980 && y <= 2040) {
      allDates.push(`${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
    }
  }
  const dates = allDates.filter((d) => d >= "2000-01-01");
  const birthDates = allDates.filter((d) => d < "2000-01-01");
  if (birthDates.length > 0) result.dataUrodzenia = birthDates[0];
  if (dates.length >= 2) {
    dates.sort();
    result.dataOd = dates[0];
    result.dataDo = dates[dates.length - 1];
  } else if (dates.length === 1) {
    result.dataOd = dates[0];
  }

  // Name
  const nameMatch = sentencja.match(/(?:cudzoziemcowi|cudzoziemca|obywatel(?:owi|a)?)\s*(?:[-–:]\s*)?([A-ZŻŹĆĄŚĘŁÓŃ][a-ząćęłńóśźż]+)\s+([A-ZŻŹĆĄŚĘŁÓŃ][a-ząćęłńóśźż]+)/);
  if (nameMatch) {
    result.imie = nameMatch[1].trim();
    result.nazwisko = nameMatch[2].trim();
  }

  // Wynagrodzenie
  const wynMatch = sentencja.match(/(?:wynagrodzeni\w+|stawk\w+)\s+(?:nie\s+ni[zż]sz\w+\s+ni[zż]\s+)?(\d[\d\s,.]+)\s*(?:z[lł]|PLN)/i);
  if (wynMatch) result.wynagrodzenie = wynMatch[1].replace(/\s/g, "").trim() + " PLN brutto";

  // Stanowisko
  const stanMatch = sentencja.match(/stanowisk\w+[:\s]+([^\n,]+)/i);
  if (stanMatch) {
    let stan = stanMatch[1].trim().replace(/^[\/\s]*w\s+charakterze\s*/i, "").trim();
    result.stanowisko = stan;
  }

  // Firma
  const firmaMatch = sentencja.match(/(?:na rzecz|podmiot\w*)[:\s]+([^\n]+?)(?:\s*,\s*(?:ul|NIP|KRS|REGON))/i);
  if (firmaMatch) result.firma = firmaMatch[1].trim();

  // Obywatelstwo
  const obywMatch = sentencja.match(/obywatelstw\w+[:\s]+([A-ZŻŹĆĄŚĘŁÓŃa-ząćęłńóśźż]+)/i);
  if (obywMatch && obywMatch[1].length > 2) result.obywatelstwo = obywMatch[1].trim();

  return result;
}

async function ocrExtract(buffer, isImage, isPdf, filename, apiKey, typPliku) {
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  const client = new Anthropic({ apiKey });

  if (buffer.byteLength > 25 * 1024 * 1024) return null;

  const base64 = Buffer.from(buffer).toString("base64");
  const model = "claude-sonnet-4-6";

  const extractionPrompt = `Ten obraz/plik to strona polskiego dokumentu imigracyjnego. Obraz moze byc OBROCONY.

ZADANIE: Wyciagnij dane i zwroc TYLKO JSON:

{"detectedType":"...","imie":"...","nazwisko":"...","dataUrodzenia":"YYYY-MM-DD","obywatelstwo":"kraj","nrPaszportu":"...","nrKartyPobytu":"...","dataOd":"YYYY-MM-DD","dataDo":"YYYY-MM-DD","stanowisko":"...","rodzajUmowy":"...","firma":"...","nrDecyzji":"...","nrOswiadczenia":"...","wynagrodzenie":"...","wymiarCzasu":"...","artykul":"..."}

ZASADY:
1. Dokument: NAGLOWEK → SENTENCJA → UZASADNIENIE. Dane bierz WYŁĄCZNIE z SENTENCJI. NIGDY z UZASADNIENIA.
2. DECYZJA II INSTANCJI (Szef UdSC, "uchylam i udzielam"):
   - nrDecyzji = sygnatura z NAGLOWKA tej decyzji, NIE numer uchylonej decyzji.
   - Dane TYLKO z części po "udzielam zezwolenia" w SENTENCJI.
3. DATY: dataOd i dataDo bierz z "wazne od ... do ..." lub "na okres od ... do ..." z SENTENCJI.
   Jesli brak "od", to dataOd = data wydania decyzji z naglowka. dataDo = "do dnia" z sentencji.
   NIGDY nie bierz dat z wezwania ("decyzja zostanie podjeta do dnia..." to termin urzedu, nie okres waznosci).
4. wynagrodzenie = TYLKO z sentencji.
5. wymiarCzasu = wymiar czasu pracy z sentencji (np. "pelny etat", "1/2 etatu", "100 godzin miesiecznie").
6. firma = PELNA nazwa z sentencji.
7. nrDecyzji = sygnatura z naglowka.
8. artykul = numer artykulu ustawy z podstawy prawnej (np. "114", "127", "159 ust. 1 pkt 1 lit. h", "13").
9. detectedType:
   - art.127 / "niebieska karta" / "blue card" → TRC_BLUE_CARD
   - art.114 / "udzielam zezwolenia na pobyt czasowy i prace" → TRC_FDK
   - art.158 / "malzonek obywatela polskiego" → TRC_MALZONEK_PL
   - art.159 / "polaczenie z rodzina" / "czlonek rodziny cudzoziemca" → TRC_POBYT_Z_CUDZ
   - art.144 / "studia" → TRC_STUDIA
   - art.195/201 / "pobyt staly" → POBYT_STALY
   - art.211/218 / "rezydent dlugoterminowy" → REZYDENT_UE
   - "status uchodzcy" / "nadaje sie status" → STATUS_UCHODZCY
   - "ochrona uzupelniajaca" → OCHRONA_UZUPELNIAJACA
   - "zezwolenie na prace" (typ A, BEZ "pobyt") → ZEZWOLENIE_A
   - formularz PSZ-OPWP / "oswiadczenie podmiotu o powierzeniu" → OSWIADCZENIE
   - "powiadomienie o powierzeniu pracy" / PSZ-PPWPU → POWIADOMIENIE_UA
   - wiza → WIZA
   - odmowa / umorzenie / cofniecie → ODMOWA
   - wniosek / zalacznik nr 1 / wezwanie / pismo / UPO → null (nie tworzy podstawy)
10. obywatelstwo: TYLKO kraj.
11. stanowisko: z sentencji.
12. OSWIADCZENIE: nrOswiadczenia = PZC/OP.G numer.
13. nrPaszportu = TYLKO numer paszportu. Numery kart pobytu (RR..., RS...) wpisz w nrKartyPobytu.
14. Pola nieznalezione = null.`;

  const mediaType = typPliku === "png" ? "image/png" : "image/jpeg";

  try {
    const contentBlock = isPdf
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } }
      : { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } };

    let response;
    if (isPdf) {
      response = await client.beta.messages.create({
        model, max_tokens: 2048,
        betas: ["pdfs-2024-09-25"],
        messages: [{ role: "user", content: [contentBlock, { type: "text", text: extractionPrompt }] }],
      });
    } else {
      response = await client.messages.create({
        model, max_tokens: 2048,
        messages: [{ role: "user", content: [contentBlock, { type: "text", text: extractionPrompt }] }],
      });
    }

    const fullText = response.content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n").trim();
    const jsonMatch = fullText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;

    const data = JSON.parse(jsonMatch[0]);
    const result = {};
    const VALID_TYPES = [
      "OSWIADCZENIE", "ZEZWOLENIE", "ZEZWOLENIE_A", "KARTA_POBYTU", "BLUE_CARD",
      "ODWOLANIE", "ZGLOSZENIE_UA", "POWIADOMIENIE_UA", "WIZA", "STATUS_UCHODZCY",
      "TRC_FDK", "TRC_BLUE_CARD", "TRC_MALZONEK_PL", "TRC_POBYT_Z_CUDZ",
      "TRC_STUDIA", "TRC_ABSOLWENT", "TRC_DZIALALNOSC", "TRC_HUMANITARNE",
      "POBYT_STALY", "REZYDENT_UE", "OCHRONA_UZUPELNIAJACA", "ODMOWA",
    ];
    // Legacy type mapping
    const TYPE_REMAP = {
      ZEZWOLENIE: "ZEZWOLENIE_A",
      BLUE_CARD: "TRC_BLUE_CARD",
      ZGLOSZENIE_UA: "POWIADOMIENIE_UA",
    };
    if (data.detectedType && VALID_TYPES.includes(data.detectedType)) {
      result.detectedType = TYPE_REMAP[data.detectedType] || data.detectedType;
    }
    if (data.imie && typeof data.imie === "string") result.imie = data.imie.trim();
    if (data.nazwisko && typeof data.nazwisko === "string") result.nazwisko = data.nazwisko.trim();
    if (data.dataUrodzenia && /^\d{4}-\d{2}-\d{2}$/.test(data.dataUrodzenia)) result.dataUrodzenia = data.dataUrodzenia;
    if (data.obywatelstwo && typeof data.obywatelstwo === "string") result.obywatelstwo = data.obywatelstwo.trim();
    if (data.nrPaszportu && typeof data.nrPaszportu === "string") result.nrPaszportu = data.nrPaszportu.trim();
    if (data.dataOd && /^\d{4}-\d{2}-\d{2}$/.test(data.dataOd)) {
      if (data.dataOd >= "2000-01-01") result.dataOd = data.dataOd;
      else if (!result.dataUrodzenia) result.dataUrodzenia = data.dataOd;
    }
    if (data.dataDo && /^\d{4}-\d{2}-\d{2}$/.test(data.dataDo)) result.dataDo = data.dataDo;
    if (data.stanowisko && typeof data.stanowisko === "string") result.stanowisko = data.stanowisko.trim();
    if (data.rodzajUmowy && typeof data.rodzajUmowy === "string") result.rodzajUmowy = data.rodzajUmowy.trim();
    if (data.firma && typeof data.firma === "string") result.firma = data.firma.trim();
    if (data.nrDecyzji && typeof data.nrDecyzji === "string") result.nrDecyzji = data.nrDecyzji.trim();
    if (data.nrOswiadczenia && typeof data.nrOswiadczenia === "string") result.nrOswiadczenia = data.nrOswiadczenia.trim();
    if (data.wynagrodzenie && typeof data.wynagrodzenie === "string") result.wynagrodzenie = data.wynagrodzenie.trim();
    if (data.wymiarCzasu && typeof data.wymiarCzasu === "string") result.wymiarCzasu = data.wymiarCzasu.trim();
    if (data.nrKartyPobytu && typeof data.nrKartyPobytu === "string") result.nrKartyPobytu = data.nrKartyPobytu.trim();
    if (data.artykul && typeof data.artykul === "string") result.artykul = data.artykul.trim();

    return Object.keys(result).length > 0 ? result : null;
  } catch (err) {
    if (err.message?.includes("401") || err.message?.includes("authentication_error")) {
      throw new Error(`ANTHROPIC_API_KEY nieważny — przerwij. ${err.message}`);
    }
    console.error(`    [OCR ERROR] ${filename}: ${err.message}`);
    return null;
  }
}

async function scrapeViaDb(attachmentId) {
  const attachment = await db.fdkAttachment.findUnique({ where: { id: attachmentId } });
  if (!attachment) return { ok: false, error: "Attachment not found" };

  const { data: fileData, error: dlError } = await supabase.storage
    .from(BUCKET).download(attachment.storagePath);
  if (dlError || !fileData) return { ok: false, error: `Download failed: ${dlError?.message}` };

  const buffer = await fileData.arrayBuffer();
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return { ok: false, error: "Brak ANTHROPIC_API_KEY" };

  const isImage = ["jpeg", "jpg", "png"].includes(attachment.typPliku);
  const isPdf = attachment.typPliku === "pdf";

  let parsed = null;
  if (isPdf) {
    try {
      const pdfParse = (await import("pdf-parse")).default;
      const pdfData = await pdfParse(Buffer.from(buffer));
      if (pdfData.text && pdfData.text.trim().length > 50) {
        parsed = parseTextBasic(pdfData.text, attachment.nazwaPliku);
      }
    } catch { /* fall through to OCR */ }
  }

  if (!parsed || !parsed.detectedType) {
    parsed = await ocrExtract(buffer, isImage, isPdf, attachment.nazwaPliku, apiKey, attachment.typPliku);
  }

  if (!parsed) return { ok: false, error: "OCR nie zwrócił danych" };

  // Apply to foreigner
  const foreigner = await db.fdkForeigner.findUnique({ where: { id: attachment.foreignerId } });
  if (!foreigner) return { ok: false, error: "Foreigner not found" };

  // Name match check (with Cyrillic transliteration)
  const extractedFullName = `${parsed.imie ?? ""} ${parsed.nazwisko ?? ""}`.trim();
  const profileFullName = `${foreigner.imie ?? ""} ${foreigner.nazwisko ?? ""}`.trim();
  const isJunkName = isJunkExtractedName(extractedFullName);

  if (extractedFullName.length > 2 && profileFullName.length > 2 && foreigner.nazwisko !== "Nowy" && !isJunkName) {
    if (!namesMatchTokens(extractedFullName, profileFullName)) {
      await db.fdkAttachment.update({
        where: { id: attachment.id },
        data: { opis: `⚠ Dokument innej osoby: ${extractedFullName}` },
      });
      await db.fdkChangeLog.create({
        data: {
          foreignerId: attachment.foreignerId, changedBy: CHANGED_BY, field: "scrape",
          oldValue: null,
          newValue: `Scrape ${attachment.nazwaPliku}: INNA OSOBA (${extractedFullName}) — profil: ${profileFullName}.`,
        },
      });
      return { ok: true, detectedType: parsed.detectedType, differentPerson: extractedFullName };
    }
  }

  // Auto-fill foreigner
  const updateData = {};
  if (parsed.imie && !foreigner.imie) updateData.imie = parsed.imie;
  if (parsed.nazwisko && foreigner.nazwisko === "Nowy") updateData.nazwisko = parsed.nazwisko;
  if (parsed.dataUrodzenia && !foreigner.dataUrodzenia) updateData.dataUrodzenia = dateUTC(parsed.dataUrodzenia);
  if (parsed.obywatelstwo && !foreigner.obywatelstwo) updateData.obywatelstwo = parsed.obywatelstwo;
  if (parsed.nrPaszportu && !foreigner.nrPaszportu) updateData.nrPaszportu = parsed.nrPaszportu;

  if (Object.keys(updateData).length > 0) {
    await db.fdkForeigner.update({ where: { id: attachment.foreignerId }, data: updateData });
    for (const [key, value] of Object.entries(updateData)) {
      await db.fdkChangeLog.create({
        data: {
          foreignerId: attachment.foreignerId, changedBy: CHANGED_BY, field: key,
          oldValue: null,
          newValue: value instanceof Date ? value.toISOString().slice(0, 10) : String(value),
        },
      });
    }
  }

  // Validation
  if (parsed.nrOswiadczenia && !/\d/.test(parsed.nrOswiadczenia)) parsed.nrOswiadczenia = null;
  if (parsed.nrDecyzji && !/\d/.test(parsed.nrDecyzji)) parsed.nrDecyzji = null;
  if (parsed.stanowisko && isJunkFieldValue(parsed.stanowisko)) parsed.stanowisko = null;
  if (parsed.firma && isJunkFieldValue(parsed.firma)) parsed.firma = null;

  const hasUsefulData = parsed.dataOd || parsed.dataDo || parsed.nrDecyzji || parsed.nrOswiadczenia
    || parsed.detectedType === "ZGLOSZENIE_UA";
  if (!hasUsefulData) {
    await db.fdkChangeLog.create({
      data: {
        foreignerId: attachment.foreignerId, changedBy: CHANGED_BY, field: "scrape",
        oldValue: null,
        newValue: `Scrape ${attachment.nazwaPliku}: brak dat i numeru — podstawa NIE utworzona.`,
      },
    });
    return { ok: true, detectedType: parsed.detectedType || "?", partial: true };
  }

  if (parsed.detectedType === "ODWOLANIE" || parsed.detectedType === "ODMOWA") {
    await db.fdkChangeLog.create({
      data: {
        foreignerId: attachment.foreignerId, changedBy: CHANGED_BY, field: "scrape",
        oldValue: null, newValue: `Rozpoznano ${parsed.detectedType === "ODMOWA" ? "odmowę" : "odwołanie"}: ${attachment.nazwaPliku}. Podstawa NIE utworzona.`,
      },
    });
    return { ok: true, detectedType: parsed.detectedType };
  }

  // No-basis documents: check filename against patterns
  const NO_BASIS_FN_PATTERNS = [
    /za[łl][aą]cznik\s*nr\s*[12]/i, /korekta/i, /wniosek/i, /wezwani[ea]/i,
    /pismo/i, /pro[sś]b[ay]/i, /upo(?:[\s_.]|$)/i, /umowa/i, /anex|aneks/i,
    /informacja.*starost/i, /pe[łl]nomocnictwo/i, /op[łl]ata/i, /ankiet/i,
    /rodo/i, /odpowied[źz]/i, /status[\s_-]*mos/i, /dyplom/i, /t[łl]umaczeni/i,
    /rachunek/i, /za[sś]wiadczeni(?!.*uczelni)/i, /(?:PPSA|BPOP|BPWP)[\s_-]/i,
    /(?:podj[eę]ci[ea]|niepodj[eę]ci[ea]|zako[nń]czeni[ea]).*pracy/i,
  ];
  const fnLower = attachment.nazwaPliku.toLowerCase();
  const isNoBasisByFilename = NO_BASIS_FN_PATTERNS.some((p) => p.test(fnLower));
  if (isNoBasisByFilename) {
    await db.fdkChangeLog.create({
      data: {
        foreignerId: attachment.foreignerId, changedBy: CHANGED_BY, field: "scrape",
        oldValue: null,
        newValue: `Scrape ${attachment.nazwaPliku}: dokument proceduralny — podstawa NIE utworzona.`,
      },
    });
    return { ok: true, detectedType: parsed.detectedType || "?", noBasis: true };
  }

  if (!parsed.detectedType) {
    await db.fdkChangeLog.create({
      data: {
        foreignerId: attachment.foreignerId, changedBy: CHANGED_BY, field: "scrape",
        oldValue: null,
        newValue: `Scrape ${attachment.nazwaPliku}: nierozpoznany typ — podstawa NIE utworzona.`,
      },
    });
    return { ok: true, detectedType: "?", partial: true };
  }

  const docType = parsed.detectedType;

  // WIZA — tworzy residence basis (pobyt), NIE employment basis
  if (docType === "WIZA" && parsed.dataDo) {
    const dataDo = dateUTC(parsed.dataDo);
    if (!foreigner.wizaDo || dataDo > foreigner.wizaDo) {
      await db.fdkForeigner.update({ where: { id: attachment.foreignerId }, data: { wizaDo: dataDo } });
    }
    // Create residence basis for WIZA
    const existingResidence = await db.fdkResidenceBasis.findFirst({
      where: { foreignerId: attachment.foreignerId, typ: "WIZA", sourceAttachmentId: attachment.id },
    }) || (parsed.nrDecyzji ? await db.fdkResidenceBasis.findFirst({
      where: { foreignerId: attachment.foreignerId, typ: "WIZA", nrDecyzji: parsed.nrDecyzji },
    }) : null);
    const residenceData = {
      foreignerId: attachment.foreignerId,
      typ: "WIZA",
      status: "BRAK_DANYCH",
      sourceAttachmentId: attachment.id,
      dataOd: parsed.dataOd ? dateUTC(parsed.dataOd) : null,
      dataDo: dataDo,
      nrDecyzji: parsed.nrDecyzji || null,
      flags: "[]",
    };
    if (existingResidence) {
      await db.fdkResidenceBasis.update({ where: { id: existingResidence.id }, data: residenceData });
    } else {
      await db.fdkResidenceBasis.create({ data: residenceData });
    }
    await db.fdkChangeLog.create({
      data: {
        foreignerId: attachment.foreignerId, changedBy: CHANGED_BY, field: "scrape",
        oldValue: null, newValue: `Rozpoznano wizę: ${attachment.nazwaPliku}. Utworzono podstawę pobytu WIZA.`,
      },
    });
    return { ok: true, detectedType: "WIZA" };
  }

  // --- Map detectedType to v2 residence + employment types ---
  // Swobodny dostęp types: firma/wynagrodzenie should be empty
  const SWOBODNY_DOSTEP = new Set([
    "OD_POBYT_STALY", "OD_REZYDENT_UE", "OD_UCHODZCA", "OD_OCHRONA_UZUP",
    "OD_UE", "OD_UK_WYSTAPIENIE", "OD_WIZA_HUMAN", "OD_MALZONEK_PL",
    "OD_CZLONEK_RODZINY", "OD_HUMANITARNE", "OD_BLUE_CARD", "OD_ABSOLWENT",
  ]);
  // Type mapping (simplified from legalizacja-config.ts mapDetectedTypeToBaseTypes)
  const TYPE_MAP = {
    TRC_FDK: { r: "TRC_FDK", e: "TRC_FDK" },
    TRC_BLUE_CARD: { r: "TRC_BLUE_CARD", e: "TRC_BLUE_CARD" },
    TRC_HUMANITARNE: { r: "TRC_HUMANITARNE", e: "OD_HUMANITARNE" },
    TRC_POBYT_Z_CUDZ: { r: "TRC_POBYT_Z_CUDZ", e: "OD_CZLONEK_RODZINY" },
    TRC_MALZONEK_PL: { r: "TRC_MALZONEK_PL", e: "OD_MALZONEK_PL" },
    TRC_STUDIA: { r: "TRC_STUDIA", e: "TRC_STUDIA" },
    TRC_ABSOLWENT: { r: "TRC_ABSOLWENT", e: "TRC_ABSOLWENT" },
    TRC_DZIALALNOSC: { r: "TRC_DZIALALNOSC", e: "TRC_DZIALALNOSC" },
    KARTA_POBYTU: { r: "KARTA_POBYTU", e: null },
    POBYT_STALY: { r: "POBYT_STALY", e: "OD_POBYT_STALY", indef: true },
    REZYDENT_UE: { r: "REZYDENT_UE", e: "OD_REZYDENT_UE", indef: true },
    STATUS_UCHODZCY: { r: "STATUS_UCHODZCY", e: "OD_UCHODZCA", indef: true },
    OCHRONA_UZUPELNIAJACA: { r: "OCHRONA_UZUPELNIAJACA", e: "OD_OCHRONA_UZUP", indef: true },
    ZEZWOLENIE_A: { r: null, e: "ZEZWOLENIE_A" },
    OSWIADCZENIE: { r: null, e: "OSWIADCZENIE" },
    POWIADOMIENIE_UA: { r: null, e: "POWIADOMIENIE_UA" },
  };

  const mapping = TYPE_MAP[docType] || { r: null, e: docType };
  const employmentType = mapping.e;
  const residenceType = mapping.r;
  const isIndefinite = mapping.indef || false;

  // --- Create/update EMPLOYMENT base (only if employmentType is set) ---
  let baseId = null;
  if (employmentType) {
    let existingBase = null;
    if (employmentType === "OSWIADCZENIE" && parsed.nrOswiadczenia) {
      existingBase = await db.fdkEmploymentBase.findFirst({
        where: { foreignerId: attachment.foreignerId, typ: employmentType, nrOswiadczenia: parsed.nrOswiadczenia },
      });
    } else if (parsed.nrDecyzji) {
      existingBase = await db.fdkEmploymentBase.findFirst({
        where: { foreignerId: attachment.foreignerId, typ: employmentType, nrDecyzji: parsed.nrDecyzji },
      });
    }
    if (!existingBase && parsed.dataOd && parsed.dataDo) {
      existingBase = await db.fdkEmploymentBase.findFirst({
        where: {
          foreignerId: attachment.foreignerId, typ: employmentType,
          dataOd: dateUTC(parsed.dataOd), dataDo: dateUTC(parsed.dataDo),
        },
      });
    }

    const isSwobodny = SWOBODNY_DOSTEP.has(employmentType);
    const baseData = {
      foreignerId: attachment.foreignerId,
      typ: employmentType,
      status: "BRAK_DANYCH",
      dataOd: parsed.dataOd ? dateUTC(parsed.dataOd) : null,
      dataDo: isIndefinite ? null : (parsed.dataDo ? dateUTC(parsed.dataDo) : null),
      rodzajUmowy: isSwobodny ? null : (parsed.rodzajUmowy || null),
      stanowisko: isSwobodny ? null : (parsed.stanowisko || null),
      firma: isSwobodny ? null : (parsed.firma || null),
      sourceAttachmentId: attachment.id,
    };

    if (employmentType === "OSWIADCZENIE") {
      baseData.nrOswiadczenia = parsed.nrOswiadczenia || null;
    } else {
      baseData.nrDecyzji = parsed.nrDecyzji || null;
    }
    if (!isSwobodny && parsed.wynagrodzenie) baseData.wynagrodzenie = parsed.wynagrodzenie;
    if (!isSwobodny && parsed.wymiarCzasu) baseData.wymiarCzasu = parsed.wymiarCzasu;

    if (existingBase) {
      const updateFields = {};
      for (const [key, value] of Object.entries(baseData)) {
        if (key === "foreignerId") continue;
        if (value !== null && value !== undefined) updateFields[key] = value;
      }
      await db.fdkEmploymentBase.update({ where: { id: existingBase.id }, data: updateFields });
      baseId = existingBase.id;
    } else {
      const base = await db.fdkEmploymentBase.create({ data: baseData });
      baseId = base.id;
    }

    await db.fdkChangeLog.create({
      data: {
        foreignerId: attachment.foreignerId, changedBy: CHANGED_BY, field: "scrape",
        oldValue: null,
        newValue: `${existingBase ? "Zaktualizowano" : "Utworzono"} podstawę zatrudnienia #${baseId} (${employmentType}) z pliku: ${attachment.nazwaPliku}`,
      },
    });
  }

  // --- Create/update RESIDENCE base (v2) ---
  if (residenceType) {
    const hasResidenceData = !!(parsed.nrDecyzji || parsed.dataOd || parsed.dataDo);
    if (hasResidenceData) {
      let existingResidence = await db.fdkResidenceBasis.findFirst({
        where: { foreignerId: attachment.foreignerId, typ: residenceType, sourceAttachmentId: attachment.id },
      });
      if (!existingResidence && parsed.nrDecyzji) {
        existingResidence = await db.fdkResidenceBasis.findFirst({
          where: { foreignerId: attachment.foreignerId, typ: residenceType, nrDecyzji: parsed.nrDecyzji },
        });
      }

      const residenceData = {
        foreignerId: attachment.foreignerId,
        typ: residenceType,
        status: "BRAK_DANYCH",
        sourceAttachmentId: attachment.id,
        dataOd: parsed.dataOd ? dateUTC(parsed.dataOd) : null,
        dataDo: isIndefinite ? null : (parsed.dataDo ? dateUTC(parsed.dataDo) : null),
        nrDecyzji: parsed.nrDecyzji || null,
        urzad: parsed.urzad || null,
        flags: "[]",
      };

      if (existingResidence) {
        const updateFields = {};
        for (const [key, value] of Object.entries(residenceData)) {
          if (key === "foreignerId") continue;
          if (value !== null && value !== undefined) updateFields[key] = value;
        }
        await db.fdkResidenceBasis.update({ where: { id: existingResidence.id }, data: updateFields });
      } else {
        await db.fdkResidenceBasis.create({ data: residenceData });
      }

      await db.fdkChangeLog.create({
        data: {
          foreignerId: attachment.foreignerId, changedBy: CHANGED_BY, field: "residence_base",
          oldValue: null,
          newValue: `${existingResidence ? "Zaktualizowano" : "Utworzono"} podstawę pobytu (${residenceType}) z pliku: ${attachment.nazwaPliku}`,
        },
      });
    }

    // Update decyzjaPobytowaDo
    if (parsed.dataDo && !isIndefinite) {
      const dataDo = dateUTC(parsed.dataDo);
      if (!foreigner.decyzjaPobytowaDo || dataDo > foreigner.decyzjaPobytowaDo) {
        await db.fdkForeigner.update({ where: { id: attachment.foreignerId }, data: { decyzjaPobytowaDo: dataDo } });
      }
    }
  }

  const partial = !parsed.dataOd || !parsed.dataDo || !parsed.detectedType;
  return { ok: true, detectedType: docType, partial };
}

// ==================== SCRAPING VALIDATION (Reguły mapowania 1.2) ====================

function validateScrapeResult(parsed, fileName, today) {
  const flags = [];

  if (!parsed || !parsed.detectedType) {
    flags.push("nierozpoznany_typ_dokumentu");
    return flags;
  }

  // Check filename vs detected type consistency
  const fnLower = fileName.toLowerCase();
  const typeFromName = detectTypeFromFileName(fnLower);
  if (typeFromName && typeFromName !== parsed.detectedType) {
    flags.push(`nazwa_pliku_niezgodna: nazwa=${typeFromName} wynik=${parsed.detectedType}`);
  }

  // Decyzja odmowna = alert krytyczny
  if (/odmow/i.test(fileName) || parsed.sentencjaOdmowa) {
    flags.push("ALERT_KRYTYCZNY: odmowa_decyzji");
  }

  // Status checks
  if (parsed.dataDo) {
    const dataDo = dateUTC(parsed.dataDo);
    const todayDate = today || new Date();
    if (dataDo < todayDate) {
      flags.push("status_WYGASLE");
    }
  }
  if (parsed.dataOd) {
    const dataOd = dateUTC(parsed.dataOd);
    const todayDate = today || new Date();
    if (dataOd > todayDate) {
      flags.push("status_W_TRAKCIE");
    }
  }

  // Pobyt stały z datą "do" → error
  if (parsed.detectedType === "POBYT_STALY" && parsed.dataDo) {
    flags.push("pobyt_staly_z_data_do");
  }

  // Nr karty jako nr paszportu
  if (parsed.nrPaszportu && /^[A-Z]{2}\d{7}$/.test(parsed.nrPaszportu)) {
    flags.push("mozliwe_nr_karty_jako_paszport");
  }

  return flags;
}

function detectTypeFromFileName(fnLower) {
  if (/decyzj.*trc|decyzj.*pobyt/i.test(fnLower)) return "KARTA_POBYTU";
  if (/decyzj.*odmow/i.test(fnLower)) return "KARTA_POBYTU"; // odmowa TRC
  if (/zezwoleni.*prac/i.test(fnLower)) return "ZEZWOLENIE_A";
  if (/o[sś]wiadczeni/i.test(fnLower)) return "OSWIADCZENIE";
  if (/kart.*pobytu/i.test(fnLower)) return "KARTA_POBYTU";
  if (/powiadomieni.*ua/i.test(fnLower)) return "ZGLOSZENIE_UA";
  if (/status.*uchod/i.test(fnLower)) return "STATUS_UCHODZCY";
  return null;
}

// ==================== MAIN ====================

async function main() {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`  SYNCHRONIZACJA FOLDERÓW DROPBOX → GETPERMIT`);
  console.log(`  Źródło: ${SOURCE_DIR}`);
  console.log(`  Tryb: ${DRY_RUN ? "DRY-RUN (raport)" : "PRODUKCYJNY"}`);
  console.log(`  Scraping: ${DO_SCRAPE ? "TAK" : "NIE"}`);
  if (ONLY_FOLDERS) console.log(`  Tylko: ${ONLY_FOLDERS.join(", ")}`);
  console.log(`${"=".repeat(60)}\n`);

  // Load checkpoint
  let checkpoint = new Set();
  if (DO_RESUME && fs.existsSync(CHECKPOINT_FILE)) {
    const data = JSON.parse(fs.readFileSync(CHECKPOINT_FILE, "utf-8"));
    checkpoint = new Set(data.processed || []);
    console.log(`Wznowienie — ${checkpoint.size} plików już przetworzonych.\n`);
  }

  // ==================== ETAP 1: INWENTARYZACJA LOKALNA ====================

  console.log("--- ETAP 1: Inwentaryzacja lokalna ---\n");

  if (!fs.existsSync(SOURCE_DIR)) {
    console.error(`Folder źródłowy nie istnieje: ${SOURCE_DIR}`);
    process.exit(1);
  }

  let personDirs;
  try {
    personDirs = fs.readdirSync(SOURCE_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch (err) {
    console.error(`Nie można odczytać katalogu: ${SOURCE_DIR}\n${err.message}`);
    process.exit(1);
  }

  if (ONLY_FOLDERS) {
    personDirs = personDirs.filter((d) =>
      ONLY_FOLDERS.some((f) => d === f || d.toLowerCase() === f.toLowerCase())
    );
  }

  console.log(`Folderów osób: ${personDirs.length}\n`);

  // Collect local inventory
  const localInventory = []; // {folder, parsed, files: [{filePath, fileName, ext, relPath, size, hash, kategoria, matchesFdk, isDuplicate}]}

  for (const personDir of personDirs) {
    const personPath = path.join(SOURCE_DIR, personDir);
    const parsed = parseFolderName(personDir);
    const allFiles = walkDir(personPath);

    const files = [];
    for (const filePath of allFiles) {
      const fileName = path.basename(filePath);
      if (isSkipFile(fileName)) continue;

      const ext = getFileExt(fileName);
      if (!IMPORTABLE_EXTS.has(ext)) continue;

      const relPath = path.relative(personPath, filePath);
      const relDir = path.dirname(relPath).toLowerCase();

      // Skip files in Duplikaty subfolder
      const isDuplicate = relDir.split(path.sep).some((d) => DEDUP_SUBDIRS.has(d.toLowerCase()));

      const stat = fs.statSync(filePath);
      const fileBuffer = fs.readFileSync(filePath);
      const hash = sha256(fileBuffer);
      const kategoria = getKategoria(relPath);
      const fdkOk = matchesFdkNaming(fileName);

      files.push({
        filePath,
        fileName,
        ext,
        relPath,
        size: stat.size,
        hash,
        mtime: stat.mtime,
        kategoria,
        matchesFdk: fdkOk,
        isDuplicate,
      });
    }

    localInventory.push({ folder: personDir, parsed, files });
    const mainFiles = files.filter((f) => !f.isDuplicate);
    const nonFdk = mainFiles.filter((f) => !f.matchesFdk);
    console.log(`  ${personDir}: ${mainFiles.length} plików${nonFdk.length > 0 ? ` (${nonFdk.length} nazwa do weryfikacji)` : ""}`);
  }

  // ==================== ETAP 2: DOPASOWANIE DO KARTOTEK ====================

  console.log("\n--- ETAP 2: Dopasowanie do kartotek w GetPermit ---\n");

  const allForeigners = await db.fdkForeigner.findMany({
    where: { hidden: false }, // skip archived/merged profiles
    select: { id: true, imie: true, nazwisko: true, nrPaszportu: true, dataUrodzenia: true, obywatelstwo: true },
  });
  console.log(`Profili w bazie: ${allForeigners.length}`);

  // Build lookup
  const foreignerMap = new Map();
  const foreignerTokens = [];
  for (const f of allForeigners) {
    const fullName = `${f.imie ?? ""} ${f.nazwisko}`.trim();
    const tokens = normalizeNameTokens(fullName);
    const key = nameKey(tokens);
    if (!foreignerMap.has(key)) foreignerMap.set(key, []);
    foreignerMap.get(key).push(f);
    foreignerTokens.push({ foreigner: f, tokens });
  }

  // Load existing attachments for dedup
  const existingAttachments = await db.fdkAttachment.findMany({
    select: { foreignerId: true, nazwaPliku: true, rozmiarBytes: true },
  });
  const attachmentDedup = new Set();       // exact: foreignerId|nazwaPliku|rozmiarBytes
  const attachmentSizeDedup = new Set();   // content dedup: foreignerId|rozmiarBytes (approximate — supplemented by hash below)
  for (const a of existingAttachments) {
    attachmentDedup.add(`${a.foreignerId}|${a.nazwaPliku}|${a.rozmiarBytes}`);
    attachmentSizeDedup.add(`${a.foreignerId}|${a.rozmiarBytes}`);
  }
  // Hash-based dedup within local inventory (across person folders)
  const localHashDedup = new Map(); // foreignerId|hash → first file path

  // Match each person
  const report = []; // report rows
  const summary = {
    totalPersons: personDirs.length,
    matched: 0,
    noProfile: 0,
    ambiguous: 0,
    filesToUpload: 0,
    filesAlreadyExist: 0,
    filesContentDup: 0,
    filesConflict: 0,
    filesDuplicate: 0,
    filesNonFdk: 0,
    scrapeOk: 0,
    scrapePartial: 0,
    scrapeError: 0,
    scrapeFlags: 0,
  };

  const doDecyzji = []; // items needing manual decision

  for (const item of localInventory) {
    const { folder, parsed, files } = item;
    const folderTokens = normalizeNameTokens(`${parsed.imie ?? ""} ${parsed.nazwisko}`.trim());
    const key = nameKey(folderTokens);

    // Match: exact key, then fuzzy (prefix match on tokens), then subset
    let matches = foreignerMap.get(key) || [];

    if (matches.length === 0 && folderTokens.length > 0) {
      // Fuzzy match: each folder token must prefix-match (3+ chars) at least one profile token
      const fuzzyMatches = foreignerTokens.filter(({ tokens }) => {
        if (tokens.length === 0) return false;
        // All folder tokens must match a profile token (exact or prefix)
        const allFolderMatch = folderTokens.every((ft) =>
          tokens.some((pt) =>
            ft === pt || (ft.length >= 3 && pt.length >= 3 && (ft.startsWith(pt.substring(0, 3)) || pt.startsWith(ft.substring(0, 3))))
          )
        );
        // All profile tokens must match a folder token (exact or prefix) — prevents matching unrelated people
        const allProfileMatch = tokens.every((pt) =>
          folderTokens.some((ft) =>
            ft === pt || (ft.length >= 3 && pt.length >= 3 && (ft.startsWith(pt.substring(0, 3)) || pt.startsWith(ft.substring(0, 3))))
          )
        );
        return allFolderMatch && allProfileMatch;
      });
      if (fuzzyMatches.length > 0) {
        matches = fuzzyMatches.map((s) => s.foreigner);
      }
    }

    if (matches.length === 0 && folderTokens.length > 0) {
      // Subset match: folder tokens ⊂ profile tokens or vice versa
      const subsetMatches = foreignerTokens.filter(({ tokens }) => {
        if (tokens.length === 0 || tokens.join("|") === key) return false;
        const aSubB = folderTokens.every((t) => tokens.includes(t));
        const bSubA = tokens.every((t) => folderTokens.includes(t));
        return aSubB || bSubA;
      });
      if (subsetMatches.length > 0) {
        matches = subsetMatches.map((s) => s.foreigner);
      }
    }

    let foreignerId = null;
    let matchStatus = "";
    let matchInfo = "";

    if (matches.length === 1) {
      foreignerId = matches[0].id;
      matchStatus = "dopasowany";
      matchInfo = `id=${foreignerId} ${matches[0].imie} ${matches[0].nazwisko}`;
      summary.matched++;
      console.log(`  ✓ ${folder} → ${matchInfo}`);
    } else if (matches.length > 1) {
      matchStatus = "niejednoznaczny";
      matchInfo = matches.map((m) => `id=${m.id} ${m.imie} ${m.nazwisko}`).join(" | ");
      summary.ambiguous++;
      doDecyzji.push({ type: "ambiguous", folder, candidates: matchInfo });
      console.log(`  ? ${folder} → NIEJEDNOZNACZNE (${matches.length}): ${matchInfo}`);
    } else {
      matchStatus = "brak_kartoteki";
      summary.noProfile++;
      doDecyzji.push({ type: "no_profile", folder, parsed });
      console.log(`  ✗ ${folder} → BRAK KARTOTEKI`);
    }

    // Compare files
    const mainFiles = files.filter((f) => !f.isDuplicate);

    for (const file of mainFiles) {
      let fileStatus = "";
      let uwagi = "";

      if (!foreignerId) {
        fileStatus = matchStatus; // inherit person status
      } else {
        // Check dedup by name + size (exact match)
        const dedupKey = `${foreignerId}|${file.fileName}|${file.size}`;
        const dedupKeyNameOnly = `${foreignerId}|${file.fileName}`;
        // Content dedup: same size at this foreigner = same content (different name)
        const dedupKeySizeOnly = `${foreignerId}|${file.size}`;

        if (attachmentDedup.has(dedupKey)) {
          fileStatus = "juz_istnieje";
          summary.filesAlreadyExist++;
        } else if (attachmentSizeDedup.has(dedupKeySizeOnly)) {
          // Same size under different name — likely duplicate content
          fileStatus = "duplikat_tresci";
          uwagi = "Ten sam rozmiar co istniejący plik (inna nazwa) — duplikat treści";
          summary.filesContentDup++;
        } else if (foreignerId && localHashDedup.has(`${foreignerId}|${file.hash}`)) {
          // Same hash within this sync batch — identical content
          fileStatus = "duplikat_tresci";
          uwagi = `Identyczna treść (hash) co: ${localHashDedup.get(`${foreignerId}|${file.hash}`)}`;
          summary.filesContentDup++;
        } else {
          // Check if same name but different size exists
          const sameNameDiffSize = [...attachmentDedup].some((k) => k.startsWith(dedupKeyNameOnly + "|") && k !== dedupKey);
          if (sameNameDiffSize) {
            fileStatus = "konflikt_wersji";
            uwagi = "Plik o tej samej nazwie, ale innym rozmiarze już istnieje";
            summary.filesConflict++;
            doDecyzji.push({ type: "conflict", folder, file: file.fileName, uwagi });
          } else {
            fileStatus = "do_wgrania";
            summary.filesToUpload++;
            // Register hash for in-batch dedup
            if (foreignerId) localHashDedup.set(`${foreignerId}|${file.hash}`, file.fileName);
          }
        }
      }

      if (!file.matchesFdk) {
        uwagi = (uwagi ? uwagi + "; " : "") + "nazwa do weryfikacji";
        summary.filesNonFdk++;
      }

      report.push({
        folder,
        foreignerId,
        matchStatus,
        matchInfo,
        fileName: file.fileName,
        relPath: file.relPath,
        size: file.size,
        hash: file.hash,
        kategoria: file.kategoria,
        fileStatus,
        scrapeResult: "",
        scrapeType: "",
        scrapeFlags: "",
        uwagi,
      });
    }

    // Report duplicate files
    const dupFiles = files.filter((f) => f.isDuplicate);
    for (const file of dupFiles) {
      summary.filesDuplicate++;
      report.push({
        folder,
        foreignerId,
        matchStatus,
        matchInfo,
        fileName: file.fileName,
        relPath: file.relPath,
        size: file.size,
        hash: file.hash,
        kategoria: "duplikat",
        fileStatus: "pominiety_duplikat",
        scrapeResult: "",
        scrapeType: "",
        scrapeFlags: "",
        uwagi: "Plik z folderu Duplikaty — pominięty",
      });
    }
  }

  // ==================== ETAP 3: RAPORT DRY-RUN ====================

  if (DRY_RUN) {
    console.log("\n--- ETAP 3: Raport dry-run ---\n");
    writeReport(report, summary, doDecyzji);
    console.log(`\nRaport zapisany: ${REPORT_MD} i ${REPORT_CSV}`);
    console.log(`\n--- CZEKAM NA AKCEPTACJĘ ---`);
    console.log(`Sprawdź raport i uruchom ponownie z --run --scrape aby wgrać pliki.\n`);
    await db.$disconnect();
    return;
  }

  // ==================== ETAP 4: UPLOAD + SCRAPING ====================

  if (DO_RUN) {
    console.log("\n--- ETAP 4: Upload + Scraping ---\n");

    const processedIds = new Set(checkpoint);
    const today = new Date();

    const filesToUpload = report.filter((r) => r.fileStatus === "do_wgrania" && r.foreignerId);
    console.log(`Plików do wgrania: ${filesToUpload.length}\n`);

    for (const row of filesToUpload) {
      const ckKey = `${row.folder}|${row.fileName}`;
      if (processedIds.has(ckKey)) {
        console.log(`  [SKIP] ${row.fileName} (checkpoint)`);
        continue;
      }

      const item = localInventory.find((i) => i.folder === row.folder);
      const fileInfo = item?.files.find((f) => f.fileName === row.fileName && !f.isDuplicate);
      if (!fileInfo) continue;

      // Upload
      try {
        const fileBuffer = fs.readFileSync(fileInfo.filePath);
        const typPliku = getTypPliku(fileInfo.ext);
        const safeName = fileInfo.fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
        const storagePath = `${row.foreignerId}/${randomUUID()}-${safeName}`;
        const mimeMap = { pdf: "application/pdf", jpeg: "image/jpeg", jpg: "image/jpeg", png: "image/png" };
        const mime = mimeMap[typPliku] ?? "application/octet-stream";

        const { error: uploadError } = await supabase.storage
          .from(BUCKET)
          .upload(storagePath, fileBuffer, { contentType: mime, upsert: false });

        if (uploadError) {
          row.scrapeResult = "upload_error";
          row.uwagi = `Upload error: ${uploadError.message}`;
          logCsv({ osoba: row.folder, plik: row.fileName, akcja: "upload", wynik: "error", komunikat: uploadError.message });
          console.log(`  [UPLOAD FAIL] ${row.fileName}: ${uploadError.message}`);
          continue;
        }

        // Create DB record
        const attachment = await db.fdkAttachment.create({
          data: {
            foreignerId: row.foreignerId,
            kategoria: row.kategoria === "archiwum" ? "glowne" : row.kategoria === "inne" ? "inne" : row.kategoria,
            nazwaWyswietlana: displayName(fileInfo.fileName),
            nazwaPliku: fileInfo.fileName,
            opis: null,
            typPliku,
            storagePath,
            rozmiarBytes: fileBuffer.length,
          },
        });

        await db.fdkChangeLog.create({
          data: {
            foreignerId: row.foreignerId,
            changedBy: CHANGED_BY,
            field: "attachment_upload",
            oldValue: null,
            newValue: `Wgrano: ${displayName(fileInfo.fileName)} (${row.kategoria}) [sync-dropbox]`,
          },
        });

        logCsv({ osoba: row.folder, plik: row.fileName, akcja: "upload", wynik: "ok", komunikat: `id=${attachment.id}` });
        console.log(`  [OK] ${row.fileName} → id=${attachment.id}`);

        // Scrape
        if (DO_SCRAPE && IMPORTABLE_EXTS.has(fileInfo.ext)) {
          try {
            const scrapeResult = await scrapeViaDb(attachment.id);
            if (scrapeResult.ok) {
              row.scrapeResult = scrapeResult.partial ? "partial" : "ok";
              row.scrapeType = scrapeResult.detectedType || "";

              const flags = validateScrapeResult(scrapeResult, fileInfo.fileName, today);
              row.scrapeFlags = flags.join("; ");
              if (flags.length > 0) summary.scrapeFlags++;

              if (scrapeResult.partial) summary.scrapePartial++;
              else summary.scrapeOk++;

              logCsv({ osoba: row.folder, plik: row.fileName, akcja: "scrape", wynik: row.scrapeResult, komunikat: `typ=${row.scrapeType} flagi=${row.scrapeFlags}` });
              console.log(`    [SCRAPE] ${row.scrapeResult} typ=${row.scrapeType}${flags.length > 0 ? ` FLAGI: ${flags.join(", ")}` : ""}`);
            } else {
              row.scrapeResult = "error";
              row.uwagi = scrapeResult.error || "";
              summary.scrapeError++;
              logCsv({ osoba: row.folder, plik: row.fileName, akcja: "scrape", wynik: "error", komunikat: scrapeResult.error });
              console.log(`    [SCRAPE FAIL] ${scrapeResult.error}`);

              // Retry once
              try {
                console.log(`    [RETRY]`);
                const retry = await scrapeViaDb(attachment.id);
                if (retry.ok) {
                  row.scrapeResult = retry.partial ? "partial" : "ok";
                  row.scrapeType = retry.detectedType || "";
                  summary.scrapeError--;
                  if (retry.partial) summary.scrapePartial++;
                  else summary.scrapeOk++;
                }
              } catch (e2) {
                console.log(`    [RETRY FAIL] ${e2.message}`);
              }
            }
          } catch (scrapeErr) {
            // Check for auth error — stop completely
            if (scrapeErr.message?.includes("ANTHROPIC_API_KEY")) {
              console.error(`\n⚠ Sesja wygasła lub klucz API nieważny. Zatrzymuję się.`);
              console.error(`Zaloguj się ponownie i uruchom z --resume.\n`);
              saveCheckpoint(processedIds);
              await db.$disconnect();
              process.exit(1);
            }
            row.scrapeResult = "error";
            row.uwagi = scrapeErr.message;
            summary.scrapeError++;
            logCsv({ osoba: row.folder, plik: row.fileName, akcja: "scrape", wynik: "error", komunikat: scrapeErr.message });
          }
        }

        processedIds.add(ckKey);
        saveCheckpoint(processedIds);

      } catch (err) {
        row.scrapeResult = "error";
        row.uwagi = err.message;
        logCsv({ osoba: row.folder, plik: row.fileName, akcja: "upload", wynik: "error", komunikat: err.message });
        console.error(`  [ERROR] ${row.fileName}: ${err.message}`);

        // Network/session error — retry once then continue
        if (err.message?.includes("fetch") || err.message?.includes("ECONNREFUSED") || err.message?.includes("timeout")) {
          console.log(`  [RETRY] ${row.fileName}`);
          // Don't retry here — just continue to next file
        }
      }
    }

    // Cleanup checkpoint
    if (fs.existsSync(CHECKPOINT_FILE)) {
      fs.unlinkSync(CHECKPOINT_FILE);
    }

    // Update report with scrape results
    writeReport(report, summary, doDecyzji);
    console.log(`\nRaport zaktualizowany: ${REPORT_MD} i ${REPORT_CSV}`);
  }

  // Print summary
  console.log(`\n${"=".repeat(60)}`);
  console.log(`  PODSUMOWANIE`);
  console.log(`${"=".repeat(60)}`);
  console.log(`  Osób:                 ${summary.totalPersons}`);
  console.log(`  Dopasowanych:         ${summary.matched}`);
  console.log(`  Brak kartoteki:       ${summary.noProfile}`);
  console.log(`  Niejednoznacznych:    ${summary.ambiguous}`);
  console.log(`  Plików do wgrania:    ${summary.filesToUpload}`);
  console.log(`  Plików już jest:      ${summary.filesAlreadyExist}`);
  console.log(`  Duplikatów treści:    ${summary.filesContentDup}`);
  console.log(`  Konfliktów wersji:    ${summary.filesConflict}`);
  console.log(`  Duplikatów (folder):  ${summary.filesDuplicate}`);
  console.log(`  Nazwy do weryfikacji: ${summary.filesNonFdk}`);
  if (DO_SCRAPE) {
    console.log(`  Scrape OK:            ${summary.scrapeOk}`);
    console.log(`  Scrape partial:       ${summary.scrapePartial}`);
    console.log(`  Scrape błąd:          ${summary.scrapeError}`);
    console.log(`  Scrape z flagami:     ${summary.scrapeFlags}`);
  }
  console.log();

  await db.$disconnect();
}

// ==================== CHECKPOINT ====================

function saveCheckpoint(processedIds) {
  fs.writeFileSync(CHECKPOINT_FILE, JSON.stringify({ processed: [...processedIds] }), "utf-8");
}

// ==================== REPORT GENERATION ====================

function writeReport(report, summary, doDecyzji) {
  // ---- CSV ----
  const csvLines = [
    "folder;kartoteka_id;status_dopasowania;kartoteka_info;plik;rel_path;rozmiar;hash;kategoria;status_pliku;scrape_wynik;scrape_typ;scrape_flagi;uwagi"
  ];
  for (const r of report) {
    csvLines.push(
      [r.folder, r.foreignerId || "", r.matchStatus, r.matchInfo, r.fileName, r.relPath,
       r.size, r.hash, r.kategoria, r.fileStatus, r.scrapeResult, r.scrapeType, r.scrapeFlags, r.uwagi]
        .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`)
        .join(";")
    );
  }
  fs.writeFileSync(REPORT_CSV, csvLines.join("\n"), "utf-8");

  // ---- Markdown ----
  const md = [];
  md.push("# Raport synchronizacji Dropbox → GetPermit\n");
  md.push(`Data: ${new Date().toISOString().slice(0, 16)}\n`);

  md.push("## Podsumowanie\n");
  md.push(`| Metryka | Wartość |`);
  md.push(`|---|---|`);
  md.push(`| Osób ogółem | ${summary.totalPersons} |`);
  md.push(`| Dopasowanych | ${summary.matched} |`);
  md.push(`| Brak kartoteki | ${summary.noProfile} |`);
  md.push(`| Niejednoznacznych | ${summary.ambiguous} |`);
  md.push(`| Plików do wgrania | ${summary.filesToUpload} |`);
  md.push(`| Plików już istnieje | ${summary.filesAlreadyExist} |`);
  md.push(`| Duplikatów treści (inna nazwa, ten sam plik) | ${summary.filesContentDup} |`);
  md.push(`| Konfliktów wersji | ${summary.filesConflict} |`);
  md.push(`| Duplikatów (folder Duplikaty) | ${summary.filesDuplicate} |`);
  md.push(`| Nazwy do weryfikacji | ${summary.filesNonFdk} |`);
  if (summary.scrapeOk || summary.scrapeError) {
    md.push(`| Scrape OK | ${summary.scrapeOk} |`);
    md.push(`| Scrape partial | ${summary.scrapePartial} |`);
    md.push(`| Scrape error | ${summary.scrapeError} |`);
    md.push(`| Scrape z flagami | ${summary.scrapeFlags} |`);
  }
  md.push("");

  // Group by person
  const byPerson = new Map();
  for (const r of report) {
    if (!byPerson.has(r.folder)) byPerson.set(r.folder, []);
    byPerson.get(r.folder).push(r);
  }

  md.push("## Szczegóły per osoba\n");
  md.push("| Osoba (folder) | Kartoteka GetPermit (ID) | Status dopasowania | Pliki do wgrania | Pliki już są | Konflikty / uwagi |");
  md.push("|---|---|---|---|---|---|");

  for (const [folder, rows] of byPerson) {
    const foreignerId = rows[0]?.foreignerId || "—";
    const matchStatus = rows[0]?.matchStatus || "—";
    const matchInfo = rows[0]?.matchInfo || "—";
    const toUpload = rows.filter((r) => r.fileStatus === "do_wgrania");
    const existing = rows.filter((r) => r.fileStatus === "juz_istnieje");
    const conflicts = rows.filter((r) => r.fileStatus === "konflikt_wersji");
    const nonFdk = rows.filter((r) => r.uwagi?.includes("nazwa do weryfikacji"));
    const scrapeFlags = rows.filter((r) => r.scrapeFlags);

    let uwagi = [];
    if (conflicts.length > 0) uwagi.push(`${conflicts.length} konflikt(ów)`);
    if (nonFdk.length > 0) uwagi.push(`${nonFdk.length} nazwa do weryfikacji`);
    if (scrapeFlags.length > 0) uwagi.push(`${scrapeFlags.length} flaga scrape`);

    md.push(`| ${folder} | ${foreignerId !== "—" ? `id=${foreignerId}` : "—"} | ${matchStatus} | ${toUpload.length} | ${existing.length} | ${uwagi.join("; ") || "—"} |`);
  }
  md.push("");

  // Do decyzji section
  if (doDecyzji.length > 0) {
    md.push("## Do decyzji zespołu\n");
    for (const item of doDecyzji) {
      if (item.type === "no_profile") {
        md.push(`- **Brak kartoteki**: ${item.folder} (${item.parsed.imie ?? "?"} ${item.parsed.nazwisko})`);
      } else if (item.type === "ambiguous") {
        md.push(`- **Niejednoznaczne**: ${item.folder} → ${item.candidates}`);
      } else if (item.type === "conflict") {
        md.push(`- **Konflikt wersji**: ${item.folder} / ${item.file} — ${item.uwagi}`);
      }
    }

    // Scrape flags
    const flagRows = report.filter((r) => r.scrapeFlags);
    if (flagRows.length > 0) {
      md.push("\n### Flagi scrapingu\n");
      for (const r of flagRows) {
        md.push(`- **${r.folder}** / ${r.fileName}: ${r.scrapeFlags}`);
      }
    }
    md.push("");
  }

  fs.writeFileSync(REPORT_MD, md.join("\n"), "utf-8");
}

// ==================== RUN ====================

main().catch((e) => {
  console.error(e);
  db.$disconnect();
  process.exit(1);
});
