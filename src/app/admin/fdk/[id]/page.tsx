import { notFound } from "next/navigation";
import Link from "next/link";
import { Container } from "@/components/ui/Container";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { ArrowLeft, Eye, Download, FileText, Shield } from "lucide-react";
import { FdkUploadForm } from "@/components/admin/fdk/FdkUploadForm";
import { ScrapeButton } from "@/components/admin/fdk/ScrapeButton";
import { AddResidenceBasisButton } from "@/components/admin/fdk/AddResidenceBasisButton";
import { ResidenceBasisActions } from "@/components/admin/fdk/ResidenceBasisActions";
import { DeleteAttachmentButton } from "@/components/admin/fdk/DeleteAttachmentButton";
import FolderSelect from "@/components/admin/fdk/FolderSelect";
import { SendHrEmailButton } from "@/components/admin/fdk/SendHrEmailButton";
import { FdkEditForeignerForm } from "@/components/admin/fdk/FdkEditForeignerForm";
import { FdkChangeHistory } from "@/components/admin/fdk/FdkChangeHistory";
import { EmploymentBasesTab } from "@/components/admin/fdk/EmploymentBasesTab";
import { ResidenceBasesTab } from "@/components/admin/fdk/ResidenceBasesTab";
import { DeleteForeignerButton } from "@/components/admin/fdk/DeleteForeignerButton";
import { ResidenceReminderButton } from "@/components/admin/fdk/ResidenceReminderButton";
import { ToggleHiddenButton } from "@/components/admin/fdk/ToggleHiddenButton";
import { PinFolderButton } from "@/components/admin/fdk/PinFolderButton";
import { withComputedStatuses, computeResidenceStatusDetailed, getCurrentEmploymentBasis } from "@/lib/fdk-queries";
import type { ResidenceStatusDetails } from "@/lib/fdk-queries";

export const metadata = { robots: { index: false, follow: false } };

const TABS = [
  { key: "overview", label: "Przegląd" },
  { key: "bases", label: "Podstawy zatrudnienia" },
  { key: "residence", label: "Podstawy pobytu" },
  { key: "hr", label: "Dane HR" },
  { key: "attachments", label: "Załączniki" },
  { key: "history", label: "Historia zmian" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

const TYPE_BADGES: Record<string, { label: string; cls: string }> = {
  ZEZWOLENIE: { label: "Zezwolenie", cls: "bg-blue-100 text-blue-800" },
  ZEZWOLENIE_A: { label: "Zezwolenie A", cls: "bg-blue-100 text-blue-800" },
  ZEZWOLENIE_A_KONT: { label: "Zezw. A kont.", cls: "bg-blue-100 text-blue-800" },
  OSWIADCZENIE: { label: "Oświadczenie", cls: "bg-green-100 text-green-800" },
  ZGLOSZENIE_UA: { label: "Powiadomienie UA", cls: "bg-pink-100 text-pink-800" },
  POWIADOMIENIE_UA: { label: "Powiadomienie UA", cls: "bg-pink-100 text-pink-800" },
  KARTA_POBYTU: { label: "TRC", cls: "bg-yellow-100 text-yellow-800" },
  TRC_FDK: { label: "TRC — FDK", cls: "bg-yellow-100 text-yellow-800" },
  TRC_HUMANITARNE: { label: "TRC humanitarne", cls: "bg-yellow-100 text-yellow-800" },
  TRC_POBYT_Z_CUDZ: { label: "TRC pobyt z cudz.", cls: "bg-yellow-100 text-yellow-800" },
  TRC_MALZONEK_PL: { label: "TRC małżonek PL", cls: "bg-yellow-100 text-yellow-800" },
  TRC_STUDIA: { label: "TRC studia", cls: "bg-yellow-100 text-yellow-800" },
  TRC_ABSOLWENT: { label: "TRC absolwent", cls: "bg-yellow-100 text-yellow-800" },
  TRC_DZIALALNOSC: { label: "TRC działalność", cls: "bg-yellow-100 text-yellow-800" },
  BLUE_CARD: { label: "Blue Card", cls: "bg-purple-100 text-purple-800" },
  TRC_BLUE_CARD: { label: "Blue Card", cls: "bg-purple-100 text-purple-800" },
  ODWOLANIE: { label: "Odwołanie", cls: "bg-orange-100 text-orange-800" },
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
  OD_CZLONEK_RODZINY: { label: "OD rodzina", cls: "bg-emerald-100 text-emerald-800" },
  OD_MALZONEK_PL: { label: "OD małżonek PL", cls: "bg-emerald-100 text-emerald-800" },
  OD_BLUE_CARD: { label: "OD Blue Card", cls: "bg-emerald-100 text-emerald-800" },
  OD_HUMANITARNE: { label: "OD humanitarne", cls: "bg-emerald-100 text-emerald-800" },
  TRC_INNY_PRACODAWCA: { label: "TRC — inny pracodawca", cls: "bg-yellow-100 text-yellow-800" },
  TRC_INNE_OKOLICZNOSCI: { label: "TRC — inne okoliczności", cls: "bg-yellow-100 text-yellow-800" },
  BLEDNY_ODCZYT: { label: "Błędny odczyt", cls: "bg-gray-100 text-gray-400" },
  STATUS_UCHODZCY: { label: "Status uchodźcy", cls: "bg-emerald-100 text-emerald-800" },
  POBYT_STALY: { label: "Pobyt stały", cls: "bg-emerald-100 text-emerald-800" },
  REZYDENT_UE: { label: "Rezydent UE", cls: "bg-emerald-100 text-emerald-800" },
};


/** Map TRC/residence base type to human-readable label for residence display */
const TRC_LABELS: Record<string, string> = {
  TRC_FDK: "TRC — FDK",
  TRC_HUMANITARNE: "TRC — humanitarne",
  TRC_POBYT_Z_CUDZ: "TRC — pobyt z cudzoziemcem",
  TRC_MALZONEK_PL: "TRC — małżonek PL",
  TRC_STUDIA: "TRC — studia",
  TRC_ABSOLWENT: "TRC — absolwent",
  TRC_DZIALALNOSC: "TRC — działalność",
  TRC_BLUE_CARD: "Blue Card",
  BLUE_CARD: "Blue Card",
  KARTA_POBYTU: "TRC",
  OD_REZYDENT_UE: "Rezydent długoterminowy UE",
  DOSTEP_REZYDENT_UE: "Rezydent długoterminowy UE",
  OD_POBYT_STALY: "Pobyt stały",
  DOSTEP_POBYT_STALY: "Pobyt stały",
  OD_UCHODZCA: "Status uchodźcy",
  OD_OCHRONA_UZUP: "Ochrona uzupełniająca",
  OD_UE: "Obywatel UE/EOG",
  OD_UK_WYSTAPIENIE: "Umowa wystąpienia (UK)",
  POBYT_CUKR: "Pobyt CUKR",
};

/**
 * Derive the best residence type label.
 * Uses residenceBases (v2) first, then falls back to employmentBases.
 * Excludes hidden/UCHYLONE records. Prioritizes by hierarchy, then latest dataDo.
 */
function getTrcLabel(
  employmentBases: { typ: string; status: string; dataDo: Date | null }[],
  typDokumentuPobytowego: string | null | undefined,
  residenceBases?: { typ: string; status: string; dataDo: Date | null }[],
): string {
  const trcTypes = Object.keys(TRC_LABELS);
  // Add v2 residence types to labels
  const V2_LABELS: Record<string, string> = {
    ...TRC_LABELS,
    POBYT_STALY: "Pobyt stały",
    REZYDENT_UE: "Rezydent długoterminowy UE",
    STATUS_UCHODZCY: "Status uchodźcy",
    OCHRONA_UZUPELNIAJACA: "Ochrona uzupełniająca",
    OBYWATEL_UE: "Obywatel UE/EOG",
    UMOWA_WYSTAPIENIA: "Umowa wystąpienia (UK)",
    TRC_INNY_PRACODAWCA: "TRC — inny pracodawca",
    TRC_INNE_OKOLICZNOSCI: "TRC — inne okoliczności",
    PESEL_UKR: "PESEL UKR",
    WIZA: "Wiza",
    RUCH_BEZWIZOWY: "Ruch bezwizowy",
    POBYT_NA_PRZEDLUZENIU: "Pobyt na przedłużeniu",
  };
  const allLabels = { ...V2_LABELS, ...TRC_LABELS };
  const HIDDEN_STATUSES = new Set(["UCHYLONE", "UMORZONE", "NIEAKTYWNE", "BLEDNY_ODCZYT"]);

  // Try residenceBases first (v2 — more accurate)
  if (residenceBases && residenceBases.length > 0) {
    const active = residenceBases
      .filter((b) => !HIDDEN_STATUSES.has(b.status) && allLabels[b.typ])
      .sort((a, b) => {
        const aTime = a.dataDo === null ? Infinity : (safeDate(a.dataDo)?.getTime() ?? 0);
        const bTime = b.dataDo === null ? Infinity : (safeDate(b.dataDo)?.getTime() ?? 0);
        return bTime - aTime;
      });
    if (active.length > 0) return allLabels[active[0].typ] ?? "TRC";
  }

  // Fallback: employmentBases (exclude hidden)
  const visible = employmentBases.filter((b) => !HIDDEN_STATUSES.has(b.status));
  const activeTrc = visible
    .filter((b) => (trcTypes.includes(b.typ) || allLabels[b.typ]) && b.typ !== "KARTA_POBYTU" && b.status === "AKTYWNE")
    .sort((a, b) => {
      const aTime = a.dataDo === null ? Infinity : (safeDate(a.dataDo)?.getTime() ?? 0);
      const bTime = b.dataDo === null ? Infinity : (safeDate(b.dataDo)?.getTime() ?? 0);
      return bTime - aTime;
    });
  if (activeTrc.length > 0) return allLabels[activeTrc[0].typ] ?? "TRC";

  const allTrc = visible
    .filter((b) => (trcTypes.includes(b.typ) || allLabels[b.typ]) && b.typ !== "KARTA_POBYTU")
    .sort((a, b) => (safeDate(b.dataDo)?.getTime() ?? 0) - (safeDate(a.dataDo)?.getTime() ?? 0));
  if (allTrc.length > 0) return allLabels[allTrc[0].typ] ?? "TRC";

  return typDokumentuPobytowego || "Karta pobytu";
}

function fmt(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const date = d instanceof Date ? d : new Date(d);
  if (isNaN(date.getTime())) return "—";
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const year = date.getUTCFullYear();
  return `${day}.${month}.${year}`;
}

/** Safely get a Date object (handles string from @db.Date). */
function safeDate(d: Date | string | null | undefined): Date | null {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  return isNaN(date.getTime()) ? null : date;
}

export default async function FdkForeignerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const user = await requireAdmin();
  const { id: idStr } = await params;
  const sp = await searchParams;
  const id = parseInt(idStr, 10);
  if (isNaN(id)) notFound();

  const foreigner = await db.fdkForeigner.findUnique({
    where: { id },
    include: {
      employmentBases: { orderBy: { dataOd: "desc" } },
      residenceBases: { orderBy: { dataOd: "desc" } },
      hrContracts: { include: { monthlyEntries: { orderBy: { miesiac: "asc" } } }, orderBy: { rok: "desc" } },
      attachments: { orderBy: [{ kategoria: "asc" }, { uploadedAt: "asc" }] },
      changeLogs: { orderBy: { changedAt: "desc" }, take: 200 },
      familyMembers: {
        include: {
          member: {
            include: {
              attachments: { orderBy: [{ uploadedAt: "asc" }] },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!foreigner) notFound();

  // Fetch all scrape logs for this foreigner (not limited by changeLogs take:200)
  const scrapeLogs = await db.fdkChangeLog.findMany({
    where: { foreignerId: id, field: "scrape" },
    select: { newValue: true },
  });

  // Filter out BLEDNY_ODCZYT bases before computing
  foreigner.employmentBases = foreigner.employmentBases.filter(b => b.status !== "BLEDNY_ODCZYT");
  foreigner.residenceBases = (foreigner.residenceBases ?? []).filter(rb => rb.status !== "BLEDNY_ODCZYT");

  // Recompute statuses from dates (pass residenceBases for Art. 108 support)
  foreigner.employmentBases = withComputedStatuses(foreigner.employmentBases, foreigner.residenceBases);

  // Single source of truth for residence status — used by header + summary
  let resDetails: ResidenceStatusDetails;
  try {
    resDetails = computeResidenceStatusDetailed(foreigner);
  } catch (e) {
    console.error(`[fdk/profile] computeResidenceStatusDetailed failed for #${id}:`, e);
    resDetails = { status: "brak", filedInTime: false, employmentContinues: false };
  }

  const activeTab: TabKey = TABS.some((t) => t.key === sp.tab) ? (sp.tab as TabKey) : "overview";

  // Check if foreigner has active residence permit (KARTA_POBYTU or BLUE_CARD)
  const now = new Date();
  // Indefinite residence types (dataDo=null means valid forever)
  const INDEFINITE_RESIDENCE_TYPES = new Set([
    "OD_REZYDENT_UE", "DOSTEP_REZYDENT_UE", "OD_POBYT_STALY", "DOSTEP_POBYT_STALY",
    "OD_UCHODZCA", "OD_OCHRONA_UZUP", "OD_UE", "DOSTEP_UE", "OD_UK_WYSTAPIENIE",
  ]);
  // Truly indefinite types for hasActiveResidence check
  const TRULY_INDEFINITE_SET = new Set([
    "POBYT_STALY", "REZYDENT_UE", "STATUS_UCHODZCY", "OCHRONA_UZUPELNIAJACA",
    "OBYWATEL_UE", "OD_POBYT_STALY", "OD_REZYDENT_UE", "OD_UCHODZCA",
    "OD_OCHRONA_UZUP", "OD_UE", "DOSTEP_POBYT_STALY", "DOSTEP_REZYDENT_UE", "DOSTEP_UE",
  ]);
  const hasActiveResidence =
    (foreigner.decyzjaPobytowaDo && foreigner.decyzjaPobytowaDo > now) ||
    foreigner.upoDoreczone ||
    foreigner.ochronaCzasowaUkr ||
    foreigner.employmentBases.some(
      (b) => (b.typ === "KARTA_POBYTU" || b.typ === "BLUE_CARD") && b.status === "AKTYWNE" && b.dataDo && b.dataDo > now
    ) ||
    foreigner.employmentBases.some(
      (b) => TRULY_INDEFINITE_SET.has(b.typ) && b.status === "AKTYWNE"
    ) ||
    foreigner.employmentBases.some(
      // TRC with dataDo=null is NOT indefinite — only count if dataDo exists and is future
      (b) => Object.keys(TRC_LABELS).includes(b.typ) && b.status === "AKTYWNE" && b.dataDo && b.dataDo > now
    ) ||
    (foreigner.residenceBases ?? []).some(
      (rb) => rb.status === "AKTYWNE" && (TRULY_INDEFINITE_SET.has(rb.typ) || (rb.dataDo && rb.dataDo > now))
    );

  return (
    <>
      <AdminHeader user={user} active="fdk" />
      <Container className="py-8">
        {/* Back + title */}
        <div className="mb-6">
          <Link href="/admin/fdk" className="mb-2 inline-flex items-center gap-1 text-sm text-accent hover:underline">
            <ArrowLeft className="h-4 w-4" /> Lista cudzoziemców
          </Link>
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <h1 className="font-display text-3xl font-extrabold text-primary">
                {foreigner.imie} {foreigner.nazwisko}
              </h1>
              {foreigner.hidden && <span className="rounded-full bg-gray-200 px-3 py-1 text-xs font-bold text-gray-600">UKRYTY</span>}
            </div>
            <div className="flex items-center gap-2">
              <ToggleHiddenButton foreignerId={foreigner.id} hidden={foreigner.hidden} />
              <DeleteForeignerButton
                foreignerId={foreigner.id}
                name={`${foreigner.imie ?? ""} ${foreigner.nazwisko}`.trim()}
                redirectTo="/admin/fdk"
                variant="button"
              />
            </div>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {foreigner.obywatelstwo && (
              <span className="text-sm text-ink/60">{foreigner.obywatelstwo}</span>
            )}
            {(() => {
              const rs = resDetails.status;
              const V2_LABELS: Record<string, string> = {
                POBYT_STALY: "Pobyt stały", REZYDENT_UE: "Rezydent UE",
                STATUS_UCHODZCY: "Status uchodźcy", OCHRONA_UZUPELNIAJACA: "Ochrona uzupełniająca",
                OBYWATEL_UE: "Obywatel UE/EOG", PESEL_UKR: "PESEL UKR", WIZA: "Wiza",
                TRC_FDK: "TRC — FDK", TRC_INNY_PRACODAWCA: "TRC — inny pracodawca",
                TRC_HUMANITARNE: "TRC — humanitarne", TRC_POBYT_Z_CUDZ: "TRC — pobyt z cudzoziemcem",
                TRC_MALZONEK_PL: "TRC — małżonek PL", TRC_STUDIA: "TRC — studia",
                TRC_ABSOLWENT: "TRC — absolwent", TRC_DZIALALNOSC: "TRC — działalność",
                TRC_INNE_OKOLICZNOSCI: "TRC — inne okoliczności", TRC_BLUE_CARD: "Blue Card",
                BLUE_CARD: "Blue Card", KARTA_POBYTU: "TRC", TRC: "TRC",
              };
              const basisLabel = resDetails.activeBasis ? (V2_LABELS[resDetails.activeBasis.typ] ?? resDetails.activeBasis.typ) : null;

              // Helper: render active basis badge
              const renderActiveBadge = () => {
                if (!resDetails.activeBasis) return null;
                if (foreigner.ochronaCzasowaUkr && resDetails.activeBasis.typ === "PESEL_UKR") {
                  return (
                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-800">
                      <Shield className="h-3 w-3" /> Ochrona czasowa (UKR)
                    </span>
                  );
                }
                if (resDetails.activeBasis.isIndefinite) {
                  return (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                      <Shield className="h-3 w-3" /> {basisLabel} — bezterminowo
                    </span>
                  );
                }
                return (
                  <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-800">
                    <Shield className="h-3 w-3" /> {basisLabel} ważna{resDetails.activeBasis.dataDo ? <> do {fmt(resDetails.activeBasis.dataDo)}</> : " — do weryfikacji"}
                  </span>
                );
              };

              if (rs === "aktualna_z_procedura") {
                return (
                  <>
                    {renderActiveBadge()}
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                      wniosek w procedurze{resDetails.pendingProcedure?.dataOd && <> od {fmt(resDetails.pendingProcedure.dataOd)}</>}
                    </span>
                  </>
                );
              }
              if (rs === "w_procedurze") {
                const uwagi = resDetails.pendingProcedure?.uwagi?.toLowerCase() ?? "";
                const procLabel = uwagi.includes("stempel") ? "W procedurze — stempel"
                  : uwagi.includes("cukr") ? "W procedurze — CUKR"
                  : "W procedurze — przedłużenie TRC";
                return (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                      <Shield className="h-3 w-3" /> {procLabel}
                      {resDetails.pendingProcedure?.dataOd && <>, złożono {fmt(resDetails.pendingProcedure.dataOd)}</>}
                      {resDetails.filedInTime && " — aktualna"}
                    </span>
                    {resDetails.pendingProcedure?.sygnatura && (
                      <span className="text-xs text-primary/50">sygn. {resDetails.pendingProcedure.sygnatura}</span>
                    )}
                  </>
                );
              }
              if (rs === "aktualna") {
                return renderActiveBadge();
              }
              if (rs === "wygasla") {
                return (
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">
                    <Shield className="h-3 w-3" /> Brak aktualnej podstawy pobytowej
                  </span>
                );
              }
              // rs === "brak"
              return null;
            })()}
            {(() => {
              const activeBasis = getCurrentEmploymentBasis(foreigner.employmentBases);
              if (activeBasis) return null; // has active employment — no "zakończył pracę"
              // Find most recent NIEAKTYWNE base with dataZakPracy
              const ended = foreigner.employmentBases
                .filter((b) => b.status === "NIEAKTYWNE" && b.dataZakPracy)
                .sort((a, b) => ((safeDate(b.dataZakPracy)?.getTime() ?? 0) - (safeDate(a.dataZakPracy)?.getTime() ?? 0)));
              if (ended.length > 0) {
                return (
                  <span className="inline-flex items-center gap-1 rounded-full bg-gray-200 px-2.5 py-0.5 text-xs font-semibold text-gray-700">
                    Zakończył pracę {fmt(ended[0].dataZakPracy)}
                  </span>
                );
              }
              return null;
            })()}
          </div>
          {/* Document expiry warnings */}
          {(() => {
            const warnings: { label: string; cls: string }[] = [];
            const MS_90D = 90 * 24 * 60 * 60 * 1000;
            // Karta pobytu expired or expiring within 90 days
            if (foreigner.nrKartyPobytu || foreigner.decyzjaPobytowaDo) {
              const kartaDo = safeDate(foreigner.decyzjaPobytowaDo);
              if (kartaDo && kartaDo < now) {
                warnings.push({ label: "Karta pobytu wygasła — do wymiany", cls: "bg-red-100 text-red-800" });
              } else if (kartaDo && kartaDo.getTime() - now.getTime() < MS_90D) {
                warnings.push({ label: "Karta pobytu kończy się wkrótce", cls: "bg-amber-100 text-amber-800" });
              }
            }
            for (const rb of (foreigner.residenceBases ?? [])) {
              const kpDo = safeDate(rb.kartaPobytuWaznaDo);
              if (kpDo) {
                if (kpDo < now) {
                  if (!warnings.some(w => w.label.includes("Karta pobytu wygasła"))) {
                    warnings.push({ label: `Karta pobytu ${rb.nrKartyPobytu ?? ""} wygasła ${fmt(kpDo)} — do wymiany`, cls: "bg-red-100 text-red-800" });
                  }
                } else if (kpDo.getTime() - now.getTime() < MS_90D) {
                  if (!warnings.some(w => w.label.includes("Karta pobytu kończy"))) {
                    warnings.push({ label: `Karta pobytu ${rb.nrKartyPobytu ?? ""} kończy się ${fmt(kpDo)}`, cls: "bg-amber-100 text-amber-800" });
                  }
                }
              }
            }
            const paszDo = safeDate(foreigner.paszportWaznyDo);
            if (paszDo && paszDo < now) {
              warnings.push({ label: "Paszport wygasł", cls: "bg-red-100 text-red-800" });
            } else if (paszDo && paszDo.getTime() - now.getTime() < MS_90D) {
              warnings.push({ label: "Paszport kończy się wkrótce", cls: "bg-amber-100 text-amber-800" });
            }
            const dokPDo = safeDate(foreigner.dokumentPodrozyDo);
            if (dokPDo && dokPDo < now) {
              warnings.push({ label: "Dokument podróży wygasł", cls: "bg-red-100 text-red-800" });
            } else if (dokPDo && dokPDo.getTime() - now.getTime() < MS_90D) {
              warnings.push({ label: "Dokument podróży kończy się wkrótce", cls: "bg-amber-100 text-amber-800" });
            }
            if (warnings.length === 0) return null;
            return (
              <div className="mt-1 flex flex-wrap gap-1">
                {warnings.map((w, i) => (
                  <span key={i} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${w.cls}`}>
                    {w.label}
                  </span>
                ))}
              </div>
            );
          })()}
        </div>

        {/* Tabs */}
        <div className="mb-8 flex gap-1 overflow-x-auto border-b border-primary/10">
          {TABS.map((tab) => (
            <Link
              key={tab.key}
              href={`/admin/fdk/${id}?tab=${tab.key}`}
              className={`whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
                activeTab === tab.key
                  ? "border-accent text-accent"
                  : "border-transparent text-primary/60 hover:text-primary"
              }`}
            >
              {tab.label}
              {tab.key === "bases" && foreigner.employmentBases.length > 0 && (
                <span className="ml-1.5 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-primary/10 px-1.5 text-[10px] font-bold">
                  {foreigner.employmentBases.length}
                </span>
              )}
              {tab.key === "residence" && (
                <span className="ml-1.5 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-primary/10 px-1.5 text-[10px] font-bold">
                  {foreigner.residenceBases.length + [foreigner.upoDoreczone, foreigner.ochronaCzasowaUkr].filter(Boolean).length}
                </span>
              )}
              {tab.key === "attachments" && foreigner.attachments.length > 0 && (
                <span className="ml-1.5 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-primary/10 px-1.5 text-[10px] font-bold">
                  {foreigner.attachments.length}
                </span>
              )}
              {tab.key === "history" && foreigner.changeLogs.length > 0 && (
                <span className="ml-1.5 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-primary/10 px-1.5 text-[10px] font-bold">
                  {foreigner.changeLogs.length}
                </span>
              )}
            </Link>
          ))}
        </div>

        {/* Tab content */}
        {activeTab === "overview" && (
          <div className="grid gap-6 md:grid-cols-2">
            <FdkEditForeignerForm foreigner={foreigner} />
            <div className="rounded-xl border border-primary/10 bg-white p-6 shadow-sm">
              <h2 className="mb-4 font-display text-lg font-bold text-primary">Podsumowanie</h2>
              <div className="space-y-3">
                {/* Podstawy pobytowe — driven by resDetails (single source of truth) */}
                <div className="text-sm text-primary/60">Podstawy pobytowe</div>
                {(() => {
                  const V2_LABELS: Record<string, string> = {
                    POBYT_STALY: "Pobyt stały", REZYDENT_UE: "Rezydent UE",
                    STATUS_UCHODZCY: "Status uchodźcy", OCHRONA_UZUPELNIAJACA: "Ochrona uzupełniająca",
                    OBYWATEL_UE: "Obywatel UE/EOG", PESEL_UKR: "PESEL UKR", WIZA: "Wiza",
                    TRC_FDK: "TRC — FDK", TRC_INNY_PRACODAWCA: "TRC — inny pracodawca",
                    TRC_HUMANITARNE: "TRC — humanitarne", TRC_POBYT_Z_CUDZ: "TRC — pobyt z cudzoziemcem",
                    TRC_MALZONEK_PL: "TRC — małżonek PL", TRC_STUDIA: "TRC — studia",
                    TRC_ABSOLWENT: "TRC — absolwent", TRC_DZIALALNOSC: "TRC — działalność",
                    TRC_INNE_OKOLICZNOSCI: "TRC — inne okoliczności", TRC_BLUE_CARD: "Blue Card",
                    BLUE_CARD: "Blue Card", KARTA_POBYTU: "TRC", TRC: "TRC",
                    RUCH_BEZWIZOWY: "Ruch bezwizowy",
                  };
                  const ab = resDetails.activeBasis;
                  const pp = resDetails.pendingProcedure;
                  const hasAny = ab || pp || foreigner.ochronaCzasowaUkr;

                  return (
                    <>
                      {/* Active basis (TRC, indefinite, visa, EU, UKR) */}
                      {ab && (() => {
                        const label = V2_LABELS[ab.typ] ?? ab.typ;
                        if (ab.typ === "PESEL_UKR" || (foreigner.ochronaCzasowaUkr && !ab.isIndefinite && !ab.dataDo)) {
                          return (
                            <div className="rounded-lg bg-sky-50 border border-sky-200 p-3 text-sm">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-sky-800">Ochrona czasowa (UKR)</span>
                                <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-700">AKTUALNA</span>
                              </div>
                            </div>
                          );
                        }
                        if (ab.isIndefinite) {
                          return (
                            <div className="rounded-lg bg-emerald-50 p-3 text-sm">
                              <div className="flex items-start justify-between">
                                <div>
                                  <div className="font-semibold text-emerald-800">{label}</div>
                                  <div className="text-emerald-700">Bezterminowo</div>
                                  {ab.nrDecyzji && <div className="mt-0.5 text-xs text-emerald-600">Nr decyzji: {ab.nrDecyzji}</div>}
                                </div>
                                <ResidenceBasisActions foreignerId={foreigner.id} basisType="karta" currentDate={undefined} />
                              </div>
                            </div>
                          );
                        }
                        // Finite basis (TRC, visa)
                        const abDo = safeDate(ab.dataDo);
                        const isExpiringSoon = abDo && abDo.getTime() - now.getTime() < 90 * 24 * 60 * 60 * 1000;
                        return (
                          <div className="rounded-lg bg-blue-50 p-3 text-sm">
                            <div className="flex items-start justify-between">
                              <div>
                                <div className="font-semibold text-blue-800">{label}</div>
                                <div className="text-blue-700">Ważna do: {fmt(ab.dataDo)}{isExpiringSoon && <span className="ml-2 text-amber-600 font-semibold">— kończy się wkrótce</span>}</div>
                                {ab.nrDecyzji && <div className="mt-0.5 text-xs text-blue-600">Nr decyzji: {ab.nrDecyzji}</div>}
                              </div>
                              <ResidenceBasisActions foreignerId={foreigner.id} basisType="karta" currentDate={ab.dataDo?.toISOString().slice(0, 10)} />
                            </div>
                          </div>
                        );
                      })()}
                      {/* No active basis but procedure exists → show expired basis info */}
                      {!ab && resDetails.status === "w_procedurze" && (() => {
                        // Find most recent expired basis for context
                        const expired = (foreigner.residenceBases ?? [])
                          .filter(rb => rb.typ !== "POBYT_NA_PRZEDLUZENIU" && rb.dataDo && rb.dataDo < now)
                          .sort((a, b) => (safeDate(b.dataDo)?.getTime() ?? 0) - (safeDate(a.dataDo)?.getTime() ?? 0));
                        const lastExp = expired[0];
                        if (lastExp) {
                          const label = V2_LABELS[lastExp.typ] ?? lastExp.typ;
                          return (
                            <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-red-800">{label}</span>
                                <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">WYGASŁA</span>
                              </div>
                              <div className="text-red-700">Ważna do: {fmt(lastExp.dataDo)}</div>
                              {resDetails.filedInTime && (
                                <div className="mt-1 text-xs text-amber-700 font-semibold">Wniosek złożony w terminie — pobyt i praca trwają do wydania decyzji (art. 108)</div>
                              )}
                            </div>
                          );
                        }
                        return null;
                      })()}
                      {/* Pending procedure (W procedurze / POBYT_NA_PRZEDLUZENIU) */}
                      {pp && !ab?.isIndefinite && (() => {
                        const uwagi = pp.uwagi?.toLowerCase() ?? "";
                        const isCukr = uwagi.includes("cukr") || (foreigner.ochronaCzasowaUkr && !uwagi.includes("stempel"));
                        const isStempel = uwagi.includes("stempel");
                        const label = isStempel
                          ? "W procedurze — stempel w paszporcie"
                          : isCukr
                            ? "Przedłużenie pobytu CUKR"
                            : "W procedurze — przedłużenie TRC";
                        // When active basis exists, procedure is "nieaktualna" (pending, not primary)
                        const isPending = !!ab;
                        return (
                          <div className={`rounded-lg border p-3 text-sm ${isPending ? "bg-amber-50/50 border-amber-100" : "bg-amber-50 border-amber-200"}`}>
                            <div className="flex items-start justify-between">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className={`font-semibold ${isPending ? "text-amber-700" : "text-amber-800"}`}>{label}</span>
                                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${isPending ? "bg-amber-100 text-amber-500" : "bg-amber-100 text-amber-700"}`}>
                                    {isPending ? "OCZEKUJĄCA" : "AKTUALNA"}
                                  </span>
                                </div>
                                <div className="text-amber-700">Wniosek złożony: {fmt(pp.dataOd)}</div>
                                {pp.sygnatura && <div className="mt-0.5 text-xs text-amber-600">Sygn.: {pp.sygnatura}</div>}
                                {pp.uwagi && <div className="mt-0.5 text-xs text-amber-600">{pp.uwagi}</div>}
                                {isPending && ab?.dataDo && (
                                  <div className="mt-1 text-xs text-amber-500">Stanie się aktualna po {fmt(ab.dataDo)} (jeśli nie wydano decyzji)</div>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                <ResidenceReminderButton foreignerId={foreigner.id} />
                                <ResidenceBasisActions foreignerId={foreigner.id} basisType="upo" currentDate={pp.dataOd?.toISOString().slice(0, 10)} currentNote={pp.uwagi ?? undefined} />
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                      {/* Ochrona czasowa UKR — only show if not already shown via activeBasis */}
                      {foreigner.ochronaCzasowaUkr && ab?.typ !== "PESEL_UKR" && !ab?.isIndefinite && (
                        <div className="rounded-lg bg-sky-50 border border-sky-200 p-3 text-sm">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-sky-800">Ochrona czasowa (UKR)</span>
                            <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-700">AKTUALNA</span>
                          </div>
                          <div className="text-xs text-sky-600 mt-1">PESEL UKR / status ochrony czasowej</div>
                        </div>
                      )}
                      {/* Fully expired, no procedure */}
                      {resDetails.status === "wygasla" && (
                        <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm">
                          <span className="font-semibold text-red-800">Brak aktualnej podstawy pobytowej</span>
                        </div>
                      )}
                      {/* Nothing at all */}
                      {!hasAny && resDetails.status === "brak" && <span className="text-sm text-primary/40">Brak podstawy pobytowej</span>}
                      <AddResidenceBasisButton foreignerId={foreigner.id} />
                    </>
                  );
                })()}
                <div className="text-sm text-primary/60">Aktualna podstawa zatrudnienia</div>
                <div className="flex flex-wrap gap-1.5">
                  {(() => {
                    const best = getCurrentEmploymentBasis(foreigner.employmentBases);
                    if (best) {
                      const badge = TYPE_BADGES[best.typ];
                      const isArt108 = (best as Record<string, unknown>)._extendedByArt108 === true;
                      return (
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2">
                            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${badge?.cls ?? "bg-gray-100"}`}>
                              {badge?.label ?? best.typ}
                            </span>
                            {isArt108 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">art. 108</span>}
                            {best.stanowisko && <span className="text-xs text-primary/60">{best.stanowisko}</span>}
                            {best.dataDo && !isArt108 && <span className="text-xs text-primary/40">do {fmt(best.dataDo)}</span>}
                          </div>
                          {isArt108 && resDetails.pendingProcedure?.sygnatura && (
                            <span className="text-xs text-amber-600">AKTYWNA do wydania decyzji w sprawie {resDetails.pendingProcedure.sygnatura}</span>
                          )}
                          {isArt108 && !resDetails.pendingProcedure?.sygnatura && (
                            <span className="text-xs text-amber-600">AKTYWNA do wydania decyzji (wniosek złożony w terminie)</span>
                          )}
                        </div>
                      );
                    }
                    // Art. 108: employment continues even without active permit
                    if (resDetails.employmentContinues) {
                      // Find the most recent expired employment basis
                      const expired = foreigner.employmentBases
                        .filter(b => b.status === "WYGASLE" || (b as Record<string, unknown>)._extendedByArt108)
                        .sort((a, b) => (safeDate(b.dataDo)?.getTime() ?? 0) - (safeDate(a.dataDo)?.getTime() ?? 0));
                      const lastExp = expired[0];
                      if (lastExp) {
                        const badge = TYPE_BADGES[lastExp.typ];
                        return (
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2">
                              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${badge?.cls ?? "bg-gray-100"}`}>
                                {badge?.label ?? lastExp.typ}
                              </span>
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">art. 108</span>
                            </div>
                            <span className="text-xs text-amber-600">
                              AKTYWNA do wydania decyzji{resDetails.pendingProcedure?.sygnatura ? ` w sprawie ${resDetails.pendingProcedure.sygnatura}` : ""} (wniosek złożony w terminie)
                            </span>
                          </div>
                        );
                      }
                    }
                    // No active basis — check for "Zakończył pracę"
                    const ended = foreigner.employmentBases
                      .filter((b) => b.status === "NIEAKTYWNE" && b.dataZakPracy)
                      .sort((a, b) => ((safeDate(b.dataZakPracy)?.getTime() ?? 0) - (safeDate(a.dataZakPracy)?.getTime() ?? 0)));
                    if (ended.length > 0) {
                      return (
                        <span className="inline-flex items-center gap-1 rounded-full bg-gray-200 px-2.5 py-1 text-xs font-semibold text-gray-700">
                          Zakończył pracę {fmt(ended[0].dataZakPracy)}
                        </span>
                      );
                    }
                    return <span className="text-sm text-primary/40">Brak</span>;
                  })()}
                </div>
                <div className="text-sm text-primary/60">Załączniki: {foreigner.attachments.length}</div>
                <div className="text-sm text-primary/60">Kontrakty HR: {foreigner.hrContracts.length}</div>
                {foreigner.jezykPreferowany && (
                  <div className="text-sm text-primary/60">
                    Język: {{ pl: "Polski", en: "English", ru: "Русский", uk: "Українська" }[foreigner.jezykPreferowany] ?? foreigner.jezykPreferowany}
                  </div>
                )}
              </div>
              {foreigner.uwagi && (
                <div className="mt-4 rounded-lg bg-yellow-50 p-3 text-sm text-yellow-800">
                  <strong>Uwagi:</strong> {foreigner.uwagi}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === "bases" && (
          <EmploymentBasesTab
            foreignerId={foreigner.id}
            bases={foreigner.employmentBases}
            hasActiveResidence={!!hasActiveResidence}
            obywatelstwo={foreigner.obywatelstwo}
          />
        )}

        {activeTab === "residence" && (
          <ResidenceBasesTab foreigner={foreigner} residenceBases={foreigner.residenceBases} />
        )}

        {activeTab === "hr" && (
          <div className="space-y-6">
            {foreigner.hrContracts.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <SendHrEmailButton foreignerId={foreigner.id} />
                <a
                  href="/api/fdk/export-hr"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-primary/15 bg-white px-3 py-1.5 text-xs font-medium text-primary shadow-sm hover:bg-primary/5"
                >
                  <FileText className="h-3.5 w-3.5" /> Eksport CSV
                </a>
              </div>
            )}
            {foreigner.hrContracts.length === 0 && (
              <p className="py-12 text-center text-primary/40">Brak danych HR</p>
            )}
            {foreigner.hrContracts.map((c) => (
              <div key={c.id} className="rounded-xl border border-primary/10 bg-white p-6 shadow-sm">
                <h3 className="mb-3 font-display text-lg font-bold text-primary">
                  Kontrakt {c.rok} — {c.rodzajUmowy}
                </h3>
                <dl className="grid gap-x-8 gap-y-1.5 text-sm sm:grid-cols-2">
                  {[
                    ["Okres", `${fmt(c.dataOd)} – ${fmt(c.dataDo)}`],
                    ["Rodzaj umowy", c.rodzajUmowy],
                    ["KUP", c.kup ? `${Number(c.kup) * 100}%` : null],
                    ["Kwota brutto min.", c.kwotaBruttoMin ? `${Number(c.kwotaBruttoMin).toLocaleString("pl-PL")} PLN` : null],
                    ["Kwota całościowa", c.kwotaCalosciowa ? `${Number(c.kwotaCalosciowa).toLocaleString("pl-PL")} PLN` : null],
                    ["Stanowisko", c.stanowisko],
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
            ))}
          </div>
        )}


        {activeTab === "attachments" && (
          <div className="space-y-6">
            {foreigner.attachments.length === 0 && (
              <p className="py-12 text-center text-primary/40">Brak załączników</p>
            )}
            {(() => {
              // Build map: attachment filename → scraped document info (type + nr)
              // Use employment bases directly — match by sourceAttachmentId or by changelog
              const attachmentDocInfo = new Map<string, { typ: string; nr: string }>();
              // PRIMARY: Match from sourceAttachmentId on bases (always current type)
              for (const base of foreigner.employmentBases) {
                if (!base.sourceAttachmentId) continue;
                const att = foreigner.attachments.find(a => a.id === base.sourceAttachmentId);
                if (att && !attachmentDocInfo.has(att.nazwaPliku)) {
                  attachmentDocInfo.set(att.nazwaPliku, {
                    typ: base.typ,
                    nr: base.nrDecyzji || base.nrOswiadczenia || base.sygnatura || "",
                  });
                }
              }
              // Also check residence bases
              for (const rb of (foreigner.residenceBases ?? [])) {
                if (!rb.sourceAttachmentId) continue;
                const att = foreigner.attachments.find(a => a.id === rb.sourceAttachmentId);
                if (att && !attachmentDocInfo.has(att.nazwaPliku)) {
                  attachmentDocInfo.set(att.nazwaPliku, {
                    typ: rb.typ,
                    nr: rb.nrDecyzji || "",
                  });
                }
              }
              // FALLBACK: Use detectedType from attachment itself (from last scrape)
              for (const att of foreigner.attachments) {
                if (!attachmentDocInfo.has(att.nazwaPliku) && att.detectedType) {
                  attachmentDocInfo.set(att.nazwaPliku, { typ: att.detectedType, nr: "" });
                }
              }

              // Split attachments by folder (new 6-folder system)
              const FOLDER_LABELS: Record<string, string> = {
                wazne: "Ważne",
                trc: "TRC",
                oswiadczenie: "Oświadczenie",
                zezwolenie: "Zezwolenie",
                wspolpraca: "Współpraca",
                dokumenty_rodziny: "Dokumenty członków rodziny",
                inne_dokumenty: "Inne dokumenty",
              };
              const FOLDER_STYLES: Record<string, string> = {
                wazne: "border-emerald-200 bg-emerald-50/50",
                trc: "border-indigo-200 bg-indigo-50/50",
                oswiadczenie: "border-amber-200 bg-amber-50/50",
                zezwolenie: "border-purple-200 bg-purple-50/50",
                wspolpraca: "border-pink-200 bg-pink-50/50",
                dokumenty_rodziny: "border-blue-200 bg-blue-50/50",
                inne_dokumenty: "",
              };

              // Group by folder, preserving order
              const folderOrder = ["wazne", "trc", "oswiadczenie", "zezwolenie", "wspolpraca", "dokumenty_rodziny", "inne_dokumenty"];
              const folderGroups = new Map<string, typeof foreigner.attachments>();
              for (const a of foreigner.attachments) {
                const folder = a.folder ?? "inne_dokumenty";
                const list = folderGroups.get(folder) ?? [];
                list.push(a);
                folderGroups.set(folder, list);
                // extraFolders: also add to additional folders (e.g. final declarations pinned to "wazne")
                for (const ef of (a.extraFolders ?? [])) {
                  if (ef !== folder) {
                    const efList = folderGroups.get(ef) ?? [];
                    if (!efList.some((x) => x.id === a.id)) efList.push(a);
                    folderGroups.set(ef, efList);
                  }
                }
              }

              const renderCard = (f: typeof foreigner.attachments[0]) => (
                <div key={f.id} className="flex items-start gap-3 rounded-lg border border-primary/10 bg-white p-4 shadow-sm">
                  <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-accent/10 text-xs font-bold uppercase text-accent">
                    {f.typPliku}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-primary">{f.nazwaWyswietlana}</p>
                    {(() => {
                      const docInfo = attachmentDocInfo.get(f.nazwaPliku);
                      if (docInfo) {
                        const badge = TYPE_BADGES[docInfo.typ];
                        return (
                          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-primary/60">
                            {badge && <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${badge.cls}`}>{badge.label}</span>}
                            <span className="font-mono">{docInfo.nr}</span>
                          </p>
                        );
                      }
                      return null;
                    })()}
                    {f.opis && (
                      <p className={`mt-0.5 text-xs ${f.opis.startsWith("\u26a0") ? "font-semibold text-amber-600" : "text-primary/50"}`}>
                        {f.opis}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <a
                        href={`/api/fdk/attachments/${f.id}?action=preview`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md bg-accent/10 px-2 py-1 text-[11px] font-medium text-accent hover:bg-accent/20"
                      >
                        <Eye className="h-3 w-3" /> Podgląd
                      </a>
                      <a
                        href={`/api/fdk/attachments/${f.id}?action=download`}
                        className="inline-flex items-center gap-1 rounded-md bg-primary/5 px-2 py-1 text-[11px] font-medium text-primary/70 hover:bg-primary/10"
                      >
                        <Download className="h-3 w-3" /> Pobierz
                      </a>
                      <FolderSelect attachmentId={f.id} currentFolder={f.folder ?? "inne_dokumenty"} />
                      {/* Pin to "Oświadczenie" — for final declarations in "Ważne" */}
                      {f.folder === "wazne" && f.detectedType === "OSWIADCZENIE" && (
                        <PinFolderButton
                          attachmentId={f.id}
                          targetFolder="oswiadczenie"
                          targetLabel="Oświadczenie"
                          isPinned={(f.extraFolders ?? []).includes("oswiadczenie")}
                        />
                      )}
                      {/* Pin to "Ważne" — for final declarations currently in "Oświadczenie" */}
                      {f.folder === "oswiadczenie" && (
                        <PinFolderButton
                          attachmentId={f.id}
                          targetFolder="wazne"
                          targetLabel="Ważne"
                          isPinned={(f.extraFolders ?? []).includes("wazne")}
                        />
                      )}
                      {(!f.folder || f.folder === "wazne" || f.folder === "inne_dokumenty" || f.folder === "trc" || f.folder === "oswiadczenie") && (
                        <ScrapeButton attachmentId={f.id} typPliku={f.typPliku} />
                      )}
                      <DeleteAttachmentButton attachmentId={f.id} nazwa={f.nazwaWyswietlana} />
                    </div>
                  </div>
                </div>
              );

              return (
                <>
                  {folderOrder.map((folder) => {
                    const files = folderGroups.get(folder);
                    // For dokumenty_rodziny, also collect from familyMembers
                    const familyFiles = folder === "dokumenty_rodziny" ? (foreigner.familyMembers ?? []) : [];
                    if ((!files || files.length === 0) && familyFiles.length === 0) return null;
                    const style = FOLDER_STYLES[folder] ?? "";
                    const label = FOLDER_LABELS[folder] ?? folder;

                    if (folder === "dokumenty_rodziny") {
                      // Group own attachments by subfolder/person
                      const byPerson = new Map<string, typeof foreigner.attachments>();
                      for (const a of (files ?? [])) {
                        const person = a.subfolder
                          || (a.opis?.startsWith("⚠ Dokument innej osoby: ") ? a.opis.replace("⚠ Dokument innej osoby: ", "") : null)
                          || "Nieprzypisane";
                        const list = byPerson.get(person) ?? [];
                        list.push(a);
                        byPerson.set(person, list);
                      }
                      const totalOwn = files?.length ?? 0;
                      const totalFamily = familyFiles.reduce((s, fm) => s + fm.member.attachments.length, 0);
                      return (
                        <div key={folder} className={`rounded-xl border ${FOLDER_STYLES.dokumenty_rodziny} p-4`}>
                          <h3 className="mb-3 font-display text-lg font-bold text-primary">
                            {label}
                            <span className="ml-2 text-sm font-normal text-primary/50">({totalOwn + totalFamily})</span>
                          </h3>
                          {/* Own attachments grouped by person */}
                          {byPerson.size > 0 && Array.from(byPerson.entries()).map(([person, pFiles]) => (
                            <div key={person} className="mb-4">
                              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-blue-700">{person}</div>
                              <div className="grid gap-3 sm:grid-cols-2">
                                {pFiles.map(renderCard)}
                              </div>
                            </div>
                          ))}
                          {/* Family member profiles (FdkFamilyMember) */}
                          {familyFiles.map((fm) => {
                            const memberName = `${fm.member.imie ?? ""} ${fm.member.nazwisko}`.trim();
                            return (
                              <div key={fm.id} className="mb-4">
                                <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-blue-700">
                                  <span>{memberName}</span>
                                  <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-medium capitalize text-blue-600">{fm.relacja}</span>
                                  <Link href={`/admin/fdk/${fm.member.id}`} className="text-[10px] text-accent hover:underline">profil #{fm.member.id}</Link>
                                </div>
                                {fm.member.attachments.length === 0 ? (
                                  <p className="text-xs text-primary/40">Brak załączników</p>
                                ) : (
                                  <div className="grid gap-3 sm:grid-cols-2">
                                    {fm.member.attachments.map(renderCard)}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      );
                    }

                    return (
                      <div key={folder} className={style ? `rounded-xl border ${style} p-4` : undefined}>
                        <h3 className="mb-3 font-display text-lg font-bold text-primary">
                          {label}
                          <span className="ml-2 text-sm font-normal text-primary/50">({files!.length})</span>
                        </h3>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {files!.map(renderCard)}
                        </div>
                      </div>
                    );
                  })}
                  {/* Any unknown folder values not in folderOrder */}
                  {Array.from(folderGroups.entries())
                    .filter(([f]) => !folderOrder.includes(f))
                    .map(([folder, files]) => (
                      <div key={folder}>
                        <h3 className="mb-3 font-display text-lg font-bold text-primary">
                          {FOLDER_LABELS[folder] ?? folder}
                          <span className="ml-2 text-sm font-normal text-primary/50">({files.length})</span>
                        </h3>
                        <div className="grid gap-3 sm:grid-cols-2">
                          {files.map(renderCard)}
                        </div>
                      </div>
                    ))}
                </>
              );
            })()}
            <FdkUploadForm foreignerId={foreigner.id} />
          </div>
        )}

        {activeTab === "history" && (
          <FdkChangeHistory logs={foreigner.changeLogs} />
        )}
      </Container>
    </>
  );
}
