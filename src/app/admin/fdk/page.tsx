import { Container } from "@/components/ui/Container";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import Link from "next/link";
import { Search, ChevronLeft, ChevronRight, Users, Paperclip, Download } from "lucide-react";
import { DeleteForeignerButton } from "@/components/admin/fdk/DeleteForeignerButton";
import { AddForeignerButton } from "@/components/admin/fdk/AddForeignerButton";
import { withComputedStatuses, computeResidenceStatus, computeResidenceStatusDetailed, getCurrentEmploymentBasis, type ResidenceStatus } from "@/lib/fdk-queries";

export const metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const VALID_PER_PAGE = [50, 100, 200];

/** Safely format a date that might be Date or string (from @db.Date). */
function fmtDateSafe(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const date = d instanceof Date ? d : new Date(d);
  if (isNaN(date.getTime())) return "—";
  return `${String(date.getUTCDate()).padStart(2, "0")}.${String(date.getUTCMonth() + 1).padStart(2, "0")}.${date.getUTCFullYear()}`;
}

/** Safely convert a date value (Date or string) to Date or null. */
function safeDateObj(d: Date | string | null | undefined): Date | null {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  return isNaN(date.getTime()) ? null : date;
}

const RESIDENCE_BADGES: Record<ResidenceStatus, { label: string; cls: string }> = {
  aktualna: { label: "Aktualna", cls: "bg-green-100 text-green-800" },
  aktualna_z_procedura: { label: "Aktualna + procedura", cls: "bg-green-100 text-green-800" },
  wygasla: { label: "Wygasła", cls: "bg-red-100 text-red-800" },
  w_procedurze: { label: "W procedurze", cls: "bg-amber-100 text-amber-800" },
  brak: { label: "Brak", cls: "bg-gray-100 text-gray-500" },
};

const TYPE_BADGES: Record<string, { label: string; cls: string }> = {
  ZEZWOLENIE: { label: "Zezwolenie", cls: "bg-blue-100 text-blue-800" },
  ZEZWOLENIE_A: { label: "Zezw. A", cls: "bg-blue-100 text-blue-800" },
  ZEZWOLENIE_A_KONT: { label: "Zezw. A kont.", cls: "bg-blue-100 text-blue-800" },
  OSWIADCZENIE: { label: "Oświadczenie", cls: "bg-green-100 text-green-800" },
  ZGLOSZENIE_UA: { label: "Powiad. UA", cls: "bg-pink-100 text-pink-800" },
  POWIADOMIENIE_UA: { label: "Powiad. UA", cls: "bg-pink-100 text-pink-800" },
  KARTA_POBYTU: { label: "TRC", cls: "bg-yellow-100 text-yellow-800" },
  TRC_FDK: { label: "TRC FDK", cls: "bg-yellow-100 text-yellow-800" },
  TRC_HUMANITARNE: { label: "TRC human.", cls: "bg-yellow-100 text-yellow-800" },
  TRC_POBYT_Z_CUDZ: { label: "TRC pobyt", cls: "bg-yellow-100 text-yellow-800" },
  TRC_MALZONEK_PL: { label: "TRC małż.", cls: "bg-yellow-100 text-yellow-800" },
  TRC_STUDIA: { label: "TRC studia", cls: "bg-yellow-100 text-yellow-800" },
  TRC_ABSOLWENT: { label: "TRC absol.", cls: "bg-yellow-100 text-yellow-800" },
  TRC_DZIALALNOSC: { label: "TRC dział.", cls: "bg-yellow-100 text-yellow-800" },
  BLUE_CARD: { label: "Blue Card", cls: "bg-purple-100 text-purple-800" },
  TRC_BLUE_CARD: { label: "Blue Card", cls: "bg-purple-100 text-purple-800" },
  DOSTEP_UE: { label: "OD UE", cls: "bg-emerald-100 text-emerald-800" },
  OD_UE: { label: "OD UE", cls: "bg-emerald-100 text-emerald-800" },
  DOSTEP_STUDENT: { label: "OD student", cls: "bg-emerald-100 text-emerald-800" },
  OD_STUDENT: { label: "OD student", cls: "bg-emerald-100 text-emerald-800" },
  DOSTEP_POBYT_STALY: { label: "OD stały", cls: "bg-emerald-100 text-emerald-800" },
  OD_POBYT_STALY: { label: "OD stały", cls: "bg-emerald-100 text-emerald-800" },
  DOSTEP_REZYDENT_UE: { label: "OD rezyd.", cls: "bg-emerald-100 text-emerald-800" },
  OD_REZYDENT_UE: { label: "OD rezyd.", cls: "bg-emerald-100 text-emerald-800" },
  DOSTEP_KARTA_POLAKA: { label: "OD KP", cls: "bg-emerald-100 text-emerald-800" },
  OD_KARTA_POLAKA: { label: "OD KP", cls: "bg-emerald-100 text-emerald-800" },
  DOSTEP_OCHRONA_MIEDZ: { label: "OD ochrona", cls: "bg-emerald-100 text-emerald-800" },
  OD_OCHRONA_UZUP: { label: "OD ochrona", cls: "bg-emerald-100 text-emerald-800" },
  OD_UCHODZCA: { label: "OD uchodź.", cls: "bg-emerald-100 text-emerald-800" },
  OD_CZLONEK_RODZINY: { label: "OD rodzina", cls: "bg-emerald-100 text-emerald-800" },
  OD_MALZONEK_PL: { label: "OD małż.", cls: "bg-emerald-100 text-emerald-800" },
  OD_HUMANITARNE: { label: "OD human.", cls: "bg-emerald-100 text-emerald-800" },
  OD_WIZA_HUMAN: { label: "OD wiza h.", cls: "bg-emerald-100 text-emerald-800" },
  DOSTEP_DYPLOM_PL: { label: "OD absol.", cls: "bg-emerald-100 text-emerald-800" },
  OD_ABSOLWENT: { label: "OD absol.", cls: "bg-emerald-100 text-emerald-800" },
  OD_UK_WYSTAPIENIE: { label: "OD UK", cls: "bg-emerald-100 text-emerald-800" },
  ODWOLANIE: { label: "Odwołanie", cls: "bg-orange-100 text-orange-800" },
};

export default async function FdkPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireAdmin();
  const sp = await searchParams;

  const q = sp.q?.trim() ?? "";
  const page = Math.max(1, parseInt(sp.page ?? "1", 10) || 1);
  const typeFilter = sp.type ?? "";
  const pobytFilter = sp.pobyt ?? "";
  const statusFilter = sp.status ?? ""; // "" = all, "aktywne" = w procesie (has active base)
  const hiddenMode = sp.hidden ?? ""; // "" = active only, "1" = hidden only, "all" = everyone
  const rawPerPage = parseInt(sp.perPage ?? "50", 10);
  const PAGE_SIZE = VALID_PER_PAGE.includes(rawPerPage) ? rawPerPage : 50;

  // Count hidden for toggle label
  const hiddenCount = await db.fdkForeigner.count({ where: { hidden: true } });

  // Build where clause
  const where: Record<string, unknown> = {};
  // Filter by hidden mode (search always shows all)
  if (!q) {
    if (hiddenMode === "1") where.hidden = true;
    else if (hiddenMode === "all") { /* no filter — show everyone */ }
    else where.hidden = false; // default: active only
  }
  if (q) {
    where.OR = [
      { nazwisko: { contains: q, mode: "insensitive" } },
      { imie: { contains: q, mode: "insensitive" } },
      { pesel: { contains: q } },
    ];
  }
  if (typeFilter) {
    if (typeFilter === "OD_") {
      // All OD_* types
      where.employmentBases = { some: { typ: { in: ["OD_UE", "OD_STUDENT", "OD_POBYT_STALY", "OD_REZYDENT_UE", "OD_KARTA_POLAKA", "OD_OCHRONA_UZUP", "OD_UCHODZCA", "OD_WIZA_HUMAN", "OD_ABSOLWENT", "OD_UK_WYSTAPIENIE", "DOSTEP_UE", "DOSTEP_STUDENT", "DOSTEP_POBYT_STALY", "DOSTEP_REZYDENT_UE", "DOSTEP_KARTA_POLAKA", "DOSTEP_OCHRONA_MIEDZ", "DOSTEP_DYPLOM_PL"] as never } } };
    } else {
      where.employmentBases = { some: { typ: typeFilter as never } };
    }
  }

  // Status filter: "w procesie" = flagged via wProcesie field
  if (statusFilter === "aktywne") {
    where.wProcesie = true;
  }

  // --- Query ---
  const skip = (page - 1) * PAGE_SIZE;
  let foreigners = pobytFilter
    ? await db.fdkForeigner.findMany({
        where: where as never,
        include: {
          employmentBases: { orderBy: [{ status: "asc" }, { dataDo: "desc" }] },
          residenceBases: { select: { typ: true, status: true, dataOd: true, dataDo: true, nrDecyzji: true, sygnatura: true, uwagi: true } },
          _count: { select: { attachments: true } },
        },
        orderBy: { nazwisko: "asc" },
      })
    : await db.fdkForeigner.findMany({
        where: where as never,
        include: {
          employmentBases: { orderBy: [{ status: "asc" }, { dataDo: "desc" }] },
          residenceBases: { select: { typ: true, status: true, dataOd: true, dataDo: true, nrDecyzji: true, sygnatura: true, uwagi: true } },
          _count: { select: { attachments: true } },
        },
        orderBy: { nazwisko: "asc" },
        skip,
        take: PAGE_SIZE,
      });

  // Recompute statuses from dates (pass residenceBases for Art. 108 support)
  // Filter out BLEDNY_ODCZYT bases before computing
  for (const f of foreigners) {
    try {
      f.employmentBases = withComputedStatuses(
        f.employmentBases.filter(b => b.status !== "BLEDNY_ODCZYT"),
        f.residenceBases?.filter(rb => rb.status !== "BLEDNY_ODCZYT"),
      );
    } catch (e) {
      console.error(`[fdk/list] withComputedStatuses failed for foreigner #${f.id}:`, e);
      // Keep original bases — don't crash the whole page
    }
  }

  // Residence filter (app-level — computed from multiple fields)
  if (pobytFilter) {
    foreigners = foreigners.filter((f) => {
      try {
        const rs = computeResidenceStatus(f);
        if (rs === pobytFilter) return true;
        // "aktualna_z_procedura" matches both "aktualna" and "w_procedurze" filters
        if (rs === "aktualna_z_procedura") return pobytFilter === "aktualna" || pobytFilter === "w_procedurze";
        return false;
      } catch { return false; }
    });
  }

  const total = pobytFilter ? foreigners.length : await db.fdkForeigner.count({ where: where as never });

  // Paginate after filter if needed
  if (pobytFilter) {
    foreigners = foreigners.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  }

  const totalPages = Math.ceil(total / PAGE_SIZE);

  function buildUrl(params: Record<string, string>) {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    if (typeFilter) u.set("type", typeFilter);
    if (pobytFilter) u.set("pobyt", pobytFilter);
    if (statusFilter) u.set("status", statusFilter);
    if (hiddenMode) u.set("hidden", hiddenMode);
    if (PAGE_SIZE !== 50) u.set("perPage", String(PAGE_SIZE));
    Object.entries(params).forEach(([k, v]) => v ? u.set(k, v) : u.delete(k));
    return `/admin/fdk?${u.toString()}`;
  }

  return (
    <>
      <AdminHeader user={user} active="fdk" />
      <Container className="py-8">
        {/* Stats */}
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-accent/10 text-accent">
              <Users className="h-6 w-6" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-extrabold text-primary">Sprawy FDK</h1>
              <p className="text-sm text-ink/60">{total} cudzoziemców{pobytFilter || typeFilter || q ? " (filtr)" : " w bazie"}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
          <AddForeignerButton />
          <a
            href="/api/fdk/export-hr"
            className="inline-flex items-center gap-2 rounded-lg border border-primary/15 bg-white px-4 py-2 text-sm font-medium text-primary shadow-sm transition-colors hover:bg-primary/5"
          >
            <Download className="h-4 w-4" />
            Eksport HR (CSV)
          </a>
          </div>
        </div>

        {/* Filters */}
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <form className="relative flex-1 min-w-[200px] max-w-md">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-primary/40" />
            <input
              type="text"
              name="q"
              defaultValue={q}
              placeholder="Szukaj po nazwisku, imieniu, PESEL..."
              className="w-full rounded-lg border border-primary/15 bg-white py-2 pl-10 pr-4 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
          </form>

          {/* Type filter */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <label className="text-xs text-primary/50">Typ:</label>
            {[
              { value: "", label: "Wszystkie" },
              { value: "ZEZWOLENIE_A", label: "Zezwolenie A" },
              { value: "OSWIADCZENIE", label: "Oświadczenie" },
              { value: "TRC_FDK", label: "TRC FDK" },
              { value: "TRC_BLUE_CARD", label: "Blue Card" },
              { value: "POWIADOMIENIE_UA", label: "Powiad. UA" },
              { value: "OD_", label: "Otwarty dostęp" },
            ].map((opt) => (
              <a
                key={opt.value}
                href={buildUrl({ type: opt.value, page: "1" })}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                  typeFilter === opt.value
                    ? "bg-accent text-white"
                    : "bg-primary/5 text-primary/70 hover:bg-primary/10"
                }`}
              >
                {opt.label}
              </a>
            ))}
          </div>

          {/* Residence basis filter */}
          <div className="flex items-center gap-1.5">
            <label className="text-xs text-primary/50">Pobyt:</label>
            {[
              { value: "", label: "Wszystkie" },
              { value: "aktualna", label: "Aktualna" },
              { value: "wygasla", label: "Wygasła" },
              { value: "w_procedurze", label: "W procedurze" },
              { value: "brak", label: "Brak" },
            ].map((opt) => (
              <a
                key={opt.value}
                href={buildUrl({ pobyt: opt.value, page: "1" })}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                  pobytFilter === opt.value
                    ? "bg-accent text-white"
                    : "bg-primary/5 text-primary/70 hover:bg-primary/10"
                }`}
              >
                {opt.label}
              </a>
            ))}
          </div>

          {/* Status filter */}
          <div className="flex items-center gap-1.5">
            <label className="text-xs text-primary/50">Status:</label>
            {[
              { value: "", label: "Wszyscy" },
              { value: "aktywne", label: "W procesie" },
            ].map((opt) => (
              <a
                key={opt.value}
                href={buildUrl({ status: opt.value, page: "1" })}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                  statusFilter === opt.value
                    ? "bg-accent text-white"
                    : "bg-primary/5 text-primary/70 hover:bg-primary/10"
                }`}
              >
                {opt.label}
              </a>
            ))}
          </div>

          <a href="/admin/fdk" className="text-xs text-accent hover:underline">Wyczyść filtry</a>

          {/* Hidden toggle */}
          {hiddenCount > 0 && (
            <div className="flex items-center gap-1">
              <a
                href={buildUrl({ hidden: "", page: "1" })}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                  hiddenMode === "" ? "bg-accent text-white" : "bg-primary/5 text-primary/70 hover:bg-primary/10"
                }`}
              >
                Aktywni
              </a>
              <a
                href={buildUrl({ hidden: "1", page: "1" })}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                  hiddenMode === "1" ? "bg-gray-600 text-white" : "bg-gray-100 text-gray-500 hover:bg-gray-200"
                }`}
              >
                Ukryci ({hiddenCount})
              </a>
              <a
                href={buildUrl({ hidden: "all", page: "1" })}
                className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                  hiddenMode === "all" ? "bg-accent text-white" : "bg-primary/5 text-primary/70 hover:bg-primary/10"
                }`}
              >
                Wszyscy
              </a>
            </div>
          )}
        </div>

        {/* Table */}
        <div className="overflow-x-auto rounded-xl border border-primary/10 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-primary/10 bg-surface text-left text-xs font-semibold uppercase tracking-wider text-primary/60">
                <th className="px-4 py-3">#</th>
                <th className="px-4 py-3">Nazwisko</th>
                <th className="px-4 py-3">Imię</th>
                <th className="px-4 py-3">Podstawa pracy</th>
                <th className="px-4 py-3">Praca do</th>
                <th className="px-4 py-3">Pobyt</th>
                <th className="px-4 py-3">Pobyt do</th>
                <th className="px-4 py-3 text-center">
                  <Paperclip className="mx-auto h-4 w-4" />
                </th>
                <th className="px-4 py-3 w-8"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-primary/5">
              {foreigners.map((f, idx) => {
                const bestBase = getCurrentEmploymentBasis(f.employmentBases);
                const isArt108 = bestBase && (bestBase as Record<string, unknown>)._extendedByArt108 === true;

                let rd = { status: "brak" as ResidenceStatus, activeBasis: undefined as { dataDo: Date | string | null; isIndefinite: boolean } | undefined, employmentContinues: false, filedInTime: false, pendingProcedure: undefined as { sygnatura?: string | null } | undefined };
                try { rd = computeResidenceStatusDetailed(f) as typeof rd; } catch { /* fallback */ }
                const rs = rd.status;
                const resBadge = RESIDENCE_BADGES[rs];

                return (
                  <tr key={f.id} className={`group relative cursor-pointer transition-colors hover:bg-accent/5 ${f.hidden ? "opacity-50" : ""}`}>
                    <td className="px-4 py-3 text-primary/40">{(page - 1) * PAGE_SIZE + idx + 1}</td>
                    <td className="px-4 py-3 font-medium text-primary">
                      <Link href={`/admin/fdk/${f.id}`} className="hover:text-accent hover:underline after:absolute after:inset-0 after:content-['']">
                        {f.nazwisko}
                      </Link>
                      {f.hidden && <span className="ml-1.5 rounded bg-gray-200 px-1.5 py-0.5 text-[9px] font-bold text-gray-500">UKRYTY</span>}
                    </td>
                    <td className="px-4 py-3 text-primary/70">{f.imie}</td>
                    <td className="px-4 py-3">
                      {(() => {
                        if (!bestBase) {
                          // Art. 108: employment continues even without active basis
                          if (rd.employmentContinues) {
                            return <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">art. 108</span>;
                          }
                          return <span className="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700">Brak</span>;
                        }
                        const badge = TYPE_BADGES[bestBase.typ];
                        return (
                          <span className="inline-flex items-center gap-1">
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge?.cls ?? "bg-gray-100 text-gray-600"}`}
                            >
                              {badge?.label ?? bestBase.typ}
                            </span>
                            {isArt108 && <span className="inline-flex items-center rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-700">108</span>}
                            {bestBase.status === "NIEAKTYWNE" && bestBase.dataZakPracy && (
                              <span className="inline-flex items-center rounded-full bg-gray-200 px-2 py-0.5 text-[10px] font-semibold text-gray-600">
                                Zakończył
                              </span>
                            )}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3 text-primary/70">
                      {isArt108 || rd.employmentContinues ? "do decyzji" : fmtDateSafe(bestBase?.dataDo ?? null)}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${resBadge.cls}`}>
                        {resBadge.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-primary/70">
                      {(() => {
                        if (rd.activeBasis?.isIndefinite) return "bezterminowo";
                        if (rd.activeBasis?.dataDo) return fmtDateSafe(rd.activeBasis.dataDo);
                        if (rd.employmentContinues || rd.filedInTime) return "do decyzji";
                        return "—";
                      })()}
                    </td>
                    <td className="px-4 py-3 text-center text-primary/40">
                      {f._count.attachments > 0 && (
                        <span className="text-xs font-medium text-accent">{f._count.attachments}</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <DeleteForeignerButton foreignerId={f.id} name={`${f.imie ?? ""} ${f.nazwisko}`.trim()} />
                    </td>
                  </tr>
                );
              })}
              {foreigners.length === 0 && (
                <tr><td colSpan={9} className="px-4 py-12 text-center text-primary/40">Brak wyników</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination + page size */}
        <div className="mt-4 flex items-center justify-between text-sm">
          <div className="flex items-center gap-4">
            <span className="text-primary/60">Strona {page} z {totalPages || 1}</span>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-primary/50">Pokaż:</span>
              {VALID_PER_PAGE.map((size) => (
                <a
                  key={size}
                  href={buildUrl({ perPage: size === 50 ? "" : String(size), page: "1" })}
                  className={`rounded px-2 py-0.5 text-xs font-medium transition-colors ${
                    PAGE_SIZE === size ? "bg-accent text-white" : "bg-primary/5 text-primary/70 hover:bg-primary/10"
                  }`}
                >
                  {size}
                </a>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            {page > 1 && (
              <Link href={buildUrl({ page: String(page - 1) })} className="inline-flex items-center gap-1 rounded-md border border-primary/15 px-3 py-1.5 text-sm hover:bg-surface">
                <ChevronLeft className="h-4 w-4" /> Poprzednia
              </Link>
            )}
            {page < totalPages && (
              <Link href={buildUrl({ page: String(page + 1) })} className="inline-flex items-center gap-1 rounded-md border border-primary/15 px-3 py-1.5 text-sm hover:bg-surface">
                Następna <ChevronRight className="h-4 w-4" />
              </Link>
            )}
          </div>
        </div>
      </Container>
    </>
  );
}
