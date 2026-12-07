"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { EmploymentBaseEditForm } from "./EmploymentBaseEditForm";
import { deleteEmploymentBaseAction } from "@/lib/fdk-actions";
import { Plus, Pencil, Trash2 } from "lucide-react";

interface EmploymentBase {
  id: number;
  foreignerId: number;
  typ: string;
  status: string;
  rodzajUmowy: string | null;
  dataOd: Date | null;
  dataDo: Date | null;
  firma: string | null;
  nrDecyzji: string | null;
  wezwanieBraki: string | null;
  powiadomienieDo: Date | null;
  uchylenie: string | null;
  startInfo: string | null;
  przedluzenie: boolean;
  przewidywanaDataPodjecia: boolean;
  przewidywanaDataKomentarz: string | null;
  reminderDate: Date | null;
  reminderCalendarEventId: number | null;
  nrOswiadczenia: string | null;
  podjeciePracy: string | null;
  podjeciePracyStatus: string | null;
  podjeciePracyData: Date | null;
  dataStartu: Date | null;
  oswCalendarEventIds: string | null;
  urzad: string | null;
  rodzajSprawy: string | null;
  dataZlozenia: Date | null;
  sposobWysylki: string | null;
  sygnatura: string | null;
  brakujaceDokumenty: string | null;
  uwagiKp: string | null;
  wynagrodzenie: string | null;
  wymiarCzasu: string | null;
  dataZgloszeniaUmowy: Date | null;
  dataPodjPracy: Date | null;
  dataNiepodjPracy: Date | null;
  dataZakPracy: Date | null;
  decyzjaOdebrana: Date | null;
  stanowisko: string | null;
  przedmiotDziela: string | null;
  dataPodjecia: Date | null;
  uwagiUa: string | null;
  uwagi: string | null;
}

interface Props {
  foreignerId: number;
  bases: EmploymentBase[];
  hasActiveResidence: boolean;
  obywatelstwo?: string | null;
}

const TYPE_BADGES: Record<string, { label: string; cls: string }> = {
  // Zezwolenia
  ZEZWOLENIE: { label: "Zezwolenie", cls: "bg-blue-100 text-blue-800" },
  ZEZWOLENIE_A: { label: "Zezwolenie A", cls: "bg-blue-100 text-blue-800" },
  ZEZWOLENIE_A_KONT: { label: "Zezw. A kont.", cls: "bg-blue-100 text-blue-800" },
  // Oświadczenie
  OSWIADCZENIE: { label: "Oświadczenie", cls: "bg-green-100 text-green-800" },
  // Powiadomienie UA
  ZGLOSZENIE_UA: { label: "Powiadomienie UA", cls: "bg-pink-100 text-pink-800" },
  POWIADOMIENIE_UA: { label: "Powiadomienie UA", cls: "bg-pink-100 text-pink-800" },
  // TRC
  KARTA_POBYTU: { label: "TRC", cls: "bg-yellow-100 text-yellow-800" },
  TRC_FDK: { label: "TRC — FDK", cls: "bg-yellow-100 text-yellow-800" },
  TRC_HUMANITARNE: { label: "TRC human.", cls: "bg-yellow-100 text-yellow-800" },
  TRC_POBYT_Z_CUDZ: { label: "TRC pobyt z cudz.", cls: "bg-yellow-100 text-yellow-800" },
  TRC_MALZONEK_PL: { label: "TRC małżonek PL", cls: "bg-yellow-100 text-yellow-800" },
  TRC_STUDIA: { label: "TRC studia", cls: "bg-yellow-100 text-yellow-800" },
  TRC_ABSOLWENT: { label: "TRC absolwent", cls: "bg-yellow-100 text-yellow-800" },
  TRC_DZIALALNOSC: { label: "TRC działaln.", cls: "bg-yellow-100 text-yellow-800" },
  // Blue Card
  BLUE_CARD: { label: "Blue Card", cls: "bg-purple-100 text-purple-800" },
  TRC_BLUE_CARD: { label: "Blue Card", cls: "bg-purple-100 text-purple-800" },
  // OD
  DOSTEP_UE: { label: "OD UE", cls: "bg-emerald-100 text-emerald-800" },
  OD_UE: { label: "OD UE", cls: "bg-emerald-100 text-emerald-800" },
  DOSTEP_STUDENT: { label: "OD student", cls: "bg-emerald-100 text-emerald-800" },
  OD_STUDENT: { label: "OD student", cls: "bg-emerald-100 text-emerald-800" },
  DOSTEP_POBYT_STALY: { label: "OD pobyt stały", cls: "bg-emerald-100 text-emerald-800" },
  OD_POBYT_STALY: { label: "OD pobyt stały", cls: "bg-emerald-100 text-emerald-800" },
  DOSTEP_REZYDENT_UE: { label: "OD rezydent UE", cls: "bg-emerald-100 text-emerald-800" },
  OD_REZYDENT_UE: { label: "OD rezydent UE", cls: "bg-emerald-100 text-emerald-800" },
  DOSTEP_KARTA_POLAKA: { label: "OD Karta Polaka", cls: "bg-emerald-100 text-emerald-800" },
  OD_KARTA_POLAKA: { label: "OD Karta Polaka", cls: "bg-emerald-100 text-emerald-800" },
  DOSTEP_OCHRONA_MIEDZ: { label: "OD ochrona", cls: "bg-emerald-100 text-emerald-800" },
  OD_OCHRONA_UZUP: { label: "OD ochrona uzup.", cls: "bg-emerald-100 text-emerald-800" },
  OD_UCHODZCA: { label: "OD uchodźca", cls: "bg-emerald-100 text-emerald-800" },
  OD_WIZA_HUMAN: { label: "OD wiza human.", cls: "bg-emerald-100 text-emerald-800" },
  DOSTEP_DYPLOM_PL: { label: "OD absolwent", cls: "bg-emerald-100 text-emerald-800" },
  OD_ABSOLWENT: { label: "OD absolwent", cls: "bg-emerald-100 text-emerald-800" },
  OD_UK_WYSTAPIENIE: { label: "OD UK", cls: "bg-emerald-100 text-emerald-800" },
  OD_BLUE_CARD: { label: "OD Blue Card", cls: "bg-emerald-100 text-emerald-800" },
  OD_MALZONEK_PL: { label: "OD małżonek PL", cls: "bg-emerald-100 text-emerald-800" },
  OD_CZLONEK_RODZINY: { label: "OD rodzina", cls: "bg-emerald-100 text-emerald-800" },
  OD_HUMANITARNE: { label: "OD humanitarne", cls: "bg-emerald-100 text-emerald-800" },
  // Nowe TRC
  TRC_INNY_PRACODAWCA: { label: "TRC — inny prac.", cls: "bg-yellow-100 text-yellow-800" },
  TRC_INNE_OKOLICZNOSCI: { label: "TRC inne okol.", cls: "bg-yellow-100 text-yellow-800" },
  // CUKR
  POBYT_CUKR: { label: "CUKR", cls: "bg-amber-100 text-amber-800" },
  // Nowe typy v2 (Reguły mapowania 10.2026)
  POBYT_STALY: { label: "Pobyt stały", cls: "bg-indigo-100 text-indigo-800" },
  REZYDENT_UE: { label: "Rezydent UE", cls: "bg-indigo-100 text-indigo-800" },
  STATUS_UCHODZCY: { label: "Status uchodźcy", cls: "bg-indigo-100 text-indigo-800" },
  OCHRONA_UZUPELNIAJACA: { label: "Ochrona uzup.", cls: "bg-indigo-100 text-indigo-800" },
  ZGODA_HUMANITARNA: { label: "Zgoda humanit.", cls: "bg-indigo-100 text-indigo-800" },
  OBYWATEL_UE: { label: "Obywatel UE", cls: "bg-indigo-100 text-indigo-800" },
  UMOWA_WYSTAPIENIA: { label: "Umowa wyst.", cls: "bg-indigo-100 text-indigo-800" },
  WIZA: { label: "Wiza", cls: "bg-sky-100 text-sky-800" },
  WIZA_HUMANITARNA: { label: "Wiza humanit.", cls: "bg-sky-100 text-sky-800" },
  RUCH_BEZWIZOWY: { label: "Ruch bezwizowy", cls: "bg-sky-100 text-sky-800" },
  POBYT_NA_PRZEDLUZENIU: { label: "Na przedłużeniu", cls: "bg-amber-100 text-amber-800" },
  PESEL_UKR: { label: "PESEL UKR", cls: "bg-pink-100 text-pink-800" },
  KARTA_POLAKA: { label: "Karta Polaka", cls: "bg-emerald-100 text-emerald-800" },
  STATUS_STUDENTA: { label: "Status studenta", cls: "bg-emerald-100 text-emerald-800" },
  STATUS_ABSOLWENTA: { label: "Status absolwenta", cls: "bg-emerald-100 text-emerald-800" },
  // Odwołanie
  ODWOLANIE: { label: "Odwołanie", cls: "bg-orange-100 text-orange-800" },
};

const STATUS_COLORS: Record<string, string> = {
  AKTYWNE: "bg-green-100 text-green-800",
  NIEAKTYWNE: "bg-gray-100 text-gray-700",
  WYGASLE: "bg-red-100 text-red-800",
  UCHYLONE: "bg-red-100 text-red-800",
  UMORZONE: "bg-red-100 text-red-800",
  W_TRAKCIE: "bg-yellow-100 text-yellow-800",
  BRAK_DANYCH: "bg-gray-100 text-gray-600",
};

function fmt(d: Date | null | undefined): string {
  if (!d) return "—";
  const day = String(d.getUTCDate()).padStart(2, "0");
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const year = d.getUTCFullYear();
  return `${day}.${month}.${year}`;
}

export function EmploymentBasesTab({ foreignerId, bases, hasActiveResidence, obywatelstwo }: Props) {
  const router = useRouter();
  const [editingBase, setEditingBase] = useState<EmploymentBase | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const handleDeleteBase = async (baseId: number) => {
    if (!confirm("Na pewno usunac te podstawe zatrudnienia? Tej operacji nie mozna cofnac.")) return;
    try {
      await deleteEmploymentBaseAction(baseId);
      router.refresh();
    } catch {
      alert("Nie udalo sie usunac podstawy.");
    }
  };

  // Only show one (most recent) active residence permit (KARTA_POBYTU or BLUE_CARD) in main view
  const residenceTypes = ["KARTA_POBYTU", "BLUE_CARD"];
  const activeResidence = bases.filter((b) => residenceTypes.includes(b.typ) && b.status === "AKTYWNE");
  const latestActiveResidence = activeResidence.length > 0 ? activeResidence[0] : null; // already sorted desc

  // Find the newest UA notification — only show that one by default
  const uaTypes = ["ZGLOSZENIE_UA", "POWIADOMIENIE_UA"];
  const uaBases = bases.filter((b) => uaTypes.includes(b.typ));
  const newestUa = uaBases.length > 0 ? uaBases[0] : null; // bases already sorted desc by dataOd

  // Determine which bases to show as "active employment bases"
  const visibleBases = showAll
    ? bases
    : bases.filter((b) => {
        // Hide superseded WP (wchłonięte by active residence)
        if (hasActiveResidence && b.typ === "ZEZWOLENIE" && b.status !== "WYGASLE" && b.status !== "UCHYLONE" && b.status !== "UMORZONE") {
          return false;
        }
        // Hide inactive/wygasle/nieaktywne/uchylone bases
        if (b.status === "NIEAKTYWNE" || b.status === "WYGASLE" || b.status === "UCHYLONE" || b.status === "UMORZONE") {
          return false;
        }
        // Hide BRAK_DANYCH without any useful data
        if (b.status === "BRAK_DANYCH" && !b.dataOd && !b.dataDo && !b.nrDecyzji && !b.nrOswiadczenia && !b.firma) {
          return false;
        }
        // Show only the most recent active residence permit, hide other active ones
        if (residenceTypes.includes(b.typ) && b.status === "AKTYWNE" && latestActiveResidence && b.id !== latestActiveResidence.id) {
          return false;
        }
        // Show only the newest UA notification, hide older ones
        if (uaTypes.includes(b.typ) && newestUa && b.id !== newestUa.id) {
          return false;
        }
        return true;
      });

  const hiddenCount = bases.length - visibleBases.length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          {hiddenCount > 0 && !showAll && (() => {
            const hiddenUa = bases.filter((b) =>
              (b.typ === "ZGLOSZENIE_UA" || b.typ === "POWIADOMIENIE_UA") && !visibleBases.includes(b)
            ).length;
            const uaNote = hiddenUa > 0 ? `, w tym ${hiddenUa} powiadomień UA` : "";
            return (
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="text-xs text-accent hover:underline"
              >
                Pokaż wszystkie ({bases.length}) — ukrytych: {hiddenCount} (wchłonięte/nieaktywne{uaNote})
              </button>
            );
          })()}
          {showAll && hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setShowAll(false)}
              className="text-xs text-accent hover:underline"
            >
              Pokaż tylko aktywne podstawy
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent/90"
        >
          <Plus className="h-4 w-4" /> Dodaj podstawę zatrudnienia
        </button>
      </div>

      {visibleBases.length === 0 && (
        <div className="py-12 text-center">
          <p className="text-primary/40">Brak aktywnych podstaw zatrudnienia</p>
          {hiddenCount > 0 && !showAll && (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-dashed border-primary/20 px-4 py-2 text-xs font-medium text-primary/50 hover:border-primary/40 hover:text-primary/70"
            >
              Pokaż wszystkie ({bases.length} wygasłych)
            </button>
          )}
        </div>
      )}

      {visibleBases.map((b) => {
        const absorbedBy = (b as unknown as Record<string, unknown>)._absorbedBy as string | undefined;
        const isSuperseded = !!absorbedBy;
        const isHidden = (b.status === "NIEAKTYWNE" && !isSuperseded) || b.status === "UCHYLONE" || b.status === "UMORZONE";
        return (
          <div
            key={b.id}
            className={`rounded-xl border bg-white p-6 shadow-sm ${
              isHidden ? "border-gray-200 opacity-40" : isSuperseded ? "border-orange-200 opacity-60" : "border-primary/10"
            }`}
          >
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${TYPE_BADGES[b.typ]?.cls ?? "bg-gray-100"}`}>
                {TYPE_BADGES[b.typ]?.label ?? b.typ}
              </span>
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${isSuperseded ? "bg-orange-100 text-orange-800" : STATUS_COLORS[b.status] ?? STATUS_COLORS.BRAK_DANYCH}`}>
                {isSuperseded ? "WCHŁONIĘTE" : b.status === "NIEAKTYWNE" && (b.typ === "POWIADOMIENIE_UA" || b.typ === "ZGLOSZENIE_UA") ? "ZASTĄPIONE" : b.status.replace("_", " ")}
              </span>
              {isSuperseded && (
                <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-700">
                  {absorbedBy}
                </span>
              )}
              {isHidden && (
                <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                  Nieaktywne
                </span>
              )}
              {b.status === "BRAK_DANYCH" && !b.typ.startsWith("OD_") && !["POWIADOMIENIE_UA", "ZGLOSZENIE_UA", "DOSTEP_UE", "DOSTEP_STUDENT", "DOSTEP_POBYT_STALY", "DOSTEP_REZYDENT_UE", "DOSTEP_KARTA_POLAKA", "DOSTEP_OCHRONA_MIEDZ", "DOSTEP_DYPLOM_PL"].includes(b.typ) && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700 animate-pulse">
                  Uzupelnij daty
                </span>
              )}
              <button
                type="button"
                onClick={() => setEditingBase(b)}
                className="ml-auto inline-flex items-center gap-1 rounded-md bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent/20"
              >
                <Pencil className="h-3 w-3" /> Edytuj
              </button>
              <button
                type="button"
                onClick={() => handleDeleteBase(b.id)}
                className="inline-flex items-center gap-1 rounded-md bg-red-50 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-100"
              >
                <Trash2 className="h-3 w-3" /> Usun
              </button>
            </div>
            <dl className="grid gap-x-8 gap-y-1.5 text-sm sm:grid-cols-2">
              {[
                /* === Pola ZAWSZE widoczne (pkt 1 — jednolite pola) === */
                ["Okres", b.dataOd || b.dataDo ? (b.dataOd && !b.dataDo ? `od ${fmt(b.dataOd)}` : `${fmt(b.dataOd)} – ${fmt(b.dataDo)}`) : "–"],
                ["Wynagrodzenie", b.wynagrodzenie || "–"],
                ["Wymiar czasu", b.wymiarCzasu],
                ["Stanowisko / rodzaj pracy", b.stanowisko ?? b.podjeciePracy ?? "–"],
                ["Rodzaj umowy", b.rodzajUmowy || "–"],
                ["Firma", b.firma || "–"],
                ["Nr", b.nrDecyzji || b.nrOswiadczenia || b.sygnatura || "–"],
                /* === Pola dodatkowe (widoczne gdy mają wartość) === */
                // Przedmiot dzieła — usunięte z widoku (pkt 3 reguł legalizacji)
                ["Urząd", b.urzad],
                ["Rodzaj sprawy", b.rodzajSprawy],
                ["Sygnatura", b.sygnatura && b.nrDecyzji && b.nrDecyzji !== b.sygnatura ? b.sygnatura : null],
                ["Nr oświadczenia", b.nrOswiadczenia && b.nrDecyzji && b.nrDecyzji !== b.nrOswiadczenia ? b.nrOswiadczenia : null],
                ["Status podjęcia", b.podjeciePracyStatus === "PODJAL" ? "Podjął pracę" : b.podjeciePracyStatus === "NIE_PODJAL" ? "Nie podjął pracy" : null],
                ["Data podjęcia pracy", b.podjeciePracyData ? fmt(b.podjeciePracyData) : null],
                ["Data rozpoczęcia pracy", b.dataStartu ? fmt(b.dataStartu) : null],
                // Calendar-derived dates
                ["Zgłoszenie umowy (kalendarz)", b.dataStartu ? (() => { const d = new Date(b.dataStartu); d.setDate(d.getDate() - 1); return fmt(d); })() : null],
                ["Notyfikacja podjęcia pracy (kalendarz)", b.dataStartu ? (() => { const d = new Date(b.dataStartu); d.setDate(d.getDate() + 7); return fmt(d); })() : null],
                ["Niepodjęcie pracy (kalendarz)", b.podjeciePracyStatus === "NIE_PODJAL" && b.dataDo ? (() => { const d = new Date(b.dataDo); d.setDate(d.getDate() + 14); return fmt(d); })() : null],
                ["Wezwanie/braki", b.wezwanieBraki],
                ["Przedłużenie", b.przedluzenie ? "Tak" : null],
                ["Podjęcie pracy potwierdzone", b.przewidywanaDataPodjecia ? "Tak" : null],
                ["Przypomnienie (55 dni)", b.reminderDate ? fmt(b.reminderDate) : null],
                ["Uchylenie", b.uchylenie],
                ["Sposób wysyłki", b.sposobWysylki],
                ["Data złożenia", b.dataZlozenia ? fmt(b.dataZlozenia) : null],
                ["Brakujące dokumenty", b.brakujaceDokumenty],
                ["Powiadomienie do", b.powiadomienieDo ? fmt(b.powiadomienieDo) : null],
                ["Decyzja odebrana", b.decyzjaOdebrana ? fmt(b.decyzjaOdebrana) : null],
                ["Data zgłoszenia umowy", b.dataZgloszeniaUmowy ? fmt(b.dataZgloszeniaUmowy) : null],
                ["Data podjęcia pracy", b.dataPodjPracy ? fmt(b.dataPodjPracy) : null],
                ["Zgłosić niepodjęcie do", b.dataNiepodjPracy ? fmt(b.dataNiepodjPracy) : null],
                ["Data zakończenia pracy", b.dataZakPracy ? fmt(b.dataZakPracy) : null],
                ["Data podjęcia (UA)", b.dataPodjecia ? fmt(b.dataPodjecia) : null],
                ["Uwagi KP", b.uwagiKp],
                ["Uwagi UA", b.uwagiUa],
                ["Uwagi", b.uwagi],
              ].map(([label, value]) =>
                value ? (
                  <div key={label as string}>
                    <dt className="text-primary/50">{label}</dt>
                    <dd className="font-medium text-primary">{value}</dd>
                  </div>
                ) : null
              )}
            </dl>
          </div>
        );
      })}

      {/* Edit modal */}
      {editingBase && (
        <EmploymentBaseEditForm
          foreignerId={foreignerId}
          base={editingBase}
          obywatelstwo={obywatelstwo}
          onClose={() => setEditingBase(null)}
        />
      )}

      {/* Create modal */}
      {showCreate && (
        <EmploymentBaseEditForm
          foreignerId={foreignerId}
          obywatelstwo={obywatelstwo}
          onClose={() => setShowCreate(false)}
        />
      )}
    </div>
  );
}
