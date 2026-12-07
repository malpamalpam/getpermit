import { describe, it, expect } from "vitest";
import { computeStatus, withComputedStatuses, computeResidenceStatusDetailed } from "./fdk-queries";
import { dateUTC } from "./legalizacja-config";

function makeDate(daysFromToday: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  d.setHours(0, 0, 0, 0);
  return d;
}

describe("computeStatus", () => {
  it("returns WYGASLE when dataDo is yesterday", () => {
    expect(
      computeStatus({ status: "AKTYWNE", dataOd: makeDate(-30), dataDo: makeDate(-1) })
    ).toBe("WYGASLE");
  });

  it("returns AKTYWNE when dataDo is today", () => {
    expect(
      computeStatus({ status: "BRAK_DANYCH", dataOd: makeDate(-10), dataDo: makeDate(0) })
    ).toBe("AKTYWNE");
  });

  it("returns AKTYWNE when dataDo is in the future", () => {
    expect(
      computeStatus({ status: "BRAK_DANYCH", dataOd: makeDate(-10), dataDo: makeDate(30) })
    ).toBe("AKTYWNE");
  });

  it("returns AKTYWNE when dataOd is today and dataDo is null", () => {
    expect(
      computeStatus({ status: "BRAK_DANYCH", dataOd: makeDate(0), dataDo: null })
    ).toBe("AKTYWNE");
  });

  it("returns W_TRAKCIE when dataOd is in the future", () => {
    expect(
      computeStatus({ status: "BRAK_DANYCH", dataOd: makeDate(5), dataDo: makeDate(30) })
    ).toBe("W_TRAKCIE");
  });

  it("returns BRAK_DANYCH when both dates are null", () => {
    expect(
      computeStatus({ status: "BRAK_DANYCH", dataOd: null, dataDo: null })
    ).toBe("BRAK_DANYCH");
  });

  it("preserves UCHYLONE regardless of dates", () => {
    expect(
      computeStatus({ status: "UCHYLONE", dataOd: makeDate(-10), dataDo: makeDate(30) })
    ).toBe("UCHYLONE");
  });

  it("preserves UMORZONE regardless of dates", () => {
    expect(
      computeStatus({ status: "UMORZONE", dataOd: makeDate(-30), dataDo: makeDate(-1) })
    ).toBe("UMORZONE");
  });

  it("returns WYGASLE for expired document even if status was AKTYWNE", () => {
    // Simulates the Borzdov case: dataDo = 10.06.2026, which is in the past
    expect(
      computeStatus({ status: "AKTYWNE", dataOd: makeDate(-100), dataDo: makeDate(-7) })
    ).toBe("WYGASLE");
  });

  it("returns AKTYWNE when dataOd is in the past and dataDo is null", () => {
    expect(
      computeStatus({ status: "BRAK_DANYCH", dataOd: makeDate(-30), dataDo: null })
    ).toBe("AKTYWNE");
  });

  it("returns WYGASLE when only dataDo exists and is past", () => {
    expect(
      computeStatus({ status: "AKTYWNE", dataOd: null, dataDo: makeDate(-1) })
    ).toBe("WYGASLE");
  });

  it("returns BRAK_DANYCH when only dataDo exists and is future (no dataOd)", () => {
    expect(
      computeStatus({ status: "BRAK_DANYCH", dataOd: null, dataDo: makeDate(30) })
    ).toBe("BRAK_DANYCH");
  });

  it("handles string dates from @db.Date (not Date objects)", () => {
    // After migration to @db.Date, Prisma may return strings
    expect(
      computeStatus({ status: "BRAK_DANYCH", dataOd: "2020-01-01" as unknown as Date, dataDo: "2030-01-01" as unknown as Date })
    ).toBe("AKTYWNE");
    expect(
      computeStatus({ status: "BRAK_DANYCH", dataOd: "2020-01-01" as unknown as Date, dataDo: "2020-06-01" as unknown as Date })
    ).toBe("WYGASLE");
  });

  it("preserves BLEDNY_ODCZYT", () => {
    expect(
      computeStatus({ status: "BLEDNY_ODCZYT", dataOd: makeDate(-10), dataDo: makeDate(30) })
    ).toBe("BLEDNY_ODCZYT");
  });
});

describe("withComputedStatuses", () => {
  it("computes statuses for an array of bases", () => {
    const bases = [
      { status: "AKTYWNE" as const, dataOd: makeDate(-30), dataDo: makeDate(-1) },
      { status: "BRAK_DANYCH" as const, dataOd: makeDate(-10), dataDo: makeDate(30) },
      { status: "UCHYLONE" as const, dataOd: makeDate(-10), dataDo: makeDate(30) },
    ];
    const result = withComputedStatuses(bases);

    expect(result[0].status).toBe("WYGASLE");
    expect(result[1].status).toBe("AKTYWNE");
    expect(result[2].status).toBe("UCHYLONE");
  });

  it("returns empty array for empty input", () => {
    expect(withComputedStatuses([])).toEqual([]);
  });
});

// ============================================================================
// computeResidenceStatusDetailed — art. 108 rules
// ============================================================================

describe("computeResidenceStatusDetailed", () => {
  const baseForeigner = {
    decyzjaPobytowaDo: null as Date | null,
    wizaDo: null as Date | null,
    upoDoreczone: null as Date | null,
    ochronaCzasowaUkr: null as boolean | null,
    employmentBases: [] as { typ: string; status: string }[],
    residenceBases: [] as { typ: string; status: string; dataOd: Date | null; dataDo: Date | null; nrDecyzji?: string | null }[],
  };

  it("(a) active TRC + pending procedure → aktualna_z_procedura, procedure is pending", () => {
    // Kazmina: TRC valid until 09.01.2027, stempel from 13.11.2025
    const result = computeResidenceStatusDetailed({
      ...baseForeigner,
      residenceBases: [
        { typ: "TRC_FDK", status: "BRAK_DANYCH", dataOd: new Date("2024-01-09T00:00:00Z"), dataDo: new Date("2027-01-09T00:00:00Z"), nrDecyzji: "DL.WIIPO.4100.16741.2023/IKS" },
        { typ: "POBYT_NA_PRZEDLUZENIU", status: "BRAK_DANYCH", dataOd: new Date("2025-11-13T00:00:00Z"), dataDo: null },
      ],
    });
    expect(result.status).toBe("aktualna_z_procedura");
    expect(result.activeBasis?.typ).toBe("TRC_FDK");
    expect(result.pendingProcedure).toBeDefined();
    expect(result.employmentContinues).toBe(false); // TRC still active, no need for art. 108
  });

  it("(b) TRC expired + application filed in time → w_procedurze, employment continues", () => {
    // Klimovich: TRC expired 16.11.2026, stempel from 11.12.2025 (before expiry)
    const result = computeResidenceStatusDetailed({
      ...baseForeigner,
      residenceBases: [
        { typ: "TRC_POBYT_Z_CUDZ", status: "BRAK_DANYCH", dataOd: new Date("2023-11-16T00:00:00Z"), dataDo: new Date("2026-11-16T00:00:00Z") },
        { typ: "POBYT_NA_PRZEDLUZENIU", status: "BRAK_DANYCH", dataOd: new Date("2025-12-11T00:00:00Z"), dataDo: null },
      ],
    });
    expect(result.status).toBe("w_procedurze");
    expect(result.filedInTime).toBe(true);
    expect(result.employmentContinues).toBe(true);
  });

  it("application filed AFTER expiry → w_procedurze, employment does NOT continue", () => {
    const result = computeResidenceStatusDetailed({
      ...baseForeigner,
      residenceBases: [
        { typ: "TRC_FDK", status: "BRAK_DANYCH", dataOd: new Date("2023-01-01T00:00:00Z"), dataDo: new Date("2025-06-01T00:00:00Z") },
        { typ: "POBYT_NA_PRZEDLUZENIU", status: "BRAK_DANYCH", dataOd: new Date("2025-09-01T00:00:00Z"), dataDo: null },
      ],
    });
    expect(result.status).toBe("w_procedurze");
    expect(result.filedInTime).toBe(false);
    expect(result.employmentContinues).toBe(false);
  });

  it("indefinite type (uchodźca) → aktualna, no procedure needed", () => {
    // Dzboeva: status uchodźcy from 26.10.2023, indefinite
    const result = computeResidenceStatusDetailed({
      ...baseForeigner,
      residenceBases: [
        { typ: "STATUS_UCHODZCY", status: "BRAK_DANYCH", dataOd: new Date("2023-10-26T00:00:00Z"), dataDo: null },
      ],
    });
    expect(result.status).toBe("aktualna");
    expect(result.activeBasis?.isIndefinite).toBe(true);
  });

  it("no bases → brak", () => {
    const result = computeResidenceStatusDetailed(baseForeigner);
    expect(result.status).toBe("brak");
  });

  it("expired TRC, no procedure → wygasla", () => {
    const result = computeResidenceStatusDetailed({
      ...baseForeigner,
      residenceBases: [
        { typ: "TRC_FDK", status: "BRAK_DANYCH", dataOd: new Date("2022-01-01T00:00:00Z"), dataDo: new Date("2024-01-01T00:00:00Z") },
      ],
    });
    expect(result.status).toBe("wygasla");
  });

  it("(a) Kazmina: active TRC returns activeBasis with correct dataDo and nrDecyzji", () => {
    const result = computeResidenceStatusDetailed({
      ...baseForeigner,
      residenceBases: [
        { typ: "TRC_FDK", status: "BRAK_DANYCH", dataOd: new Date("2024-01-09T00:00:00Z"), dataDo: new Date("2027-01-09T00:00:00Z"), nrDecyzji: "DL.WIIPO.4100.16741.2023/IKS" },
        { typ: "POBYT_NA_PRZEDLUZENIU", status: "BRAK_DANYCH", dataOd: new Date("2025-11-13T00:00:00Z"), dataDo: null, sygnatura: "WSC-II-P.6151.133032.2025" },
      ],
    });
    expect(result.status).toBe("aktualna_z_procedura");
    expect(result.activeBasis?.dataDo?.toISOString().slice(0, 10)).toBe("2027-01-09");
    expect(result.activeBasis?.nrDecyzji).toBe("DL.WIIPO.4100.16741.2023/IKS");
    expect(result.pendingProcedure?.sygnatura).toBe("WSC-II-P.6151.133032.2025");
    // Before TRC expires, procedure is pending (not active)
    expect(result.employmentContinues).toBe(false);
  });

  it("(b) Klimovich: TRC expired + filed in time → pendingProcedure with sygnatura", () => {
    const result = computeResidenceStatusDetailed({
      ...baseForeigner,
      residenceBases: [
        { typ: "TRC_POBYT_Z_CUDZ", status: "BRAK_DANYCH", dataOd: new Date("2023-11-16T00:00:00Z"), dataDo: new Date("2026-11-16T00:00:00Z"), nrDecyzji: "WSC-II-I.6151.63838.2023" },
        { typ: "POBYT_NA_PRZEDLUZENIU", status: "BRAK_DANYCH", dataOd: new Date("2025-12-11T00:00:00Z"), dataDo: null, sygnatura: "WSC-II-I.6151.155880.2025" },
      ],
    });
    expect(result.status).toBe("w_procedurze");
    expect(result.filedInTime).toBe(true);
    expect(result.employmentContinues).toBe(true);
    expect(result.pendingProcedure?.sygnatura).toBe("WSC-II-I.6151.155880.2025");
  });

  it("decision issued → procedure closes, new basis from decision", () => {
    // After decision: new TRC active, POBYT_NA_PRZEDLUZENIU with dataDo = decision date
    const result = computeResidenceStatusDetailed({
      ...baseForeigner,
      residenceBases: [
        { typ: "TRC_POBYT_Z_CUDZ", status: "BRAK_DANYCH", dataOd: new Date("2023-11-16T00:00:00Z"), dataDo: new Date("2026-11-16T00:00:00Z") },
        { typ: "POBYT_NA_PRZEDLUZENIU", status: "BRAK_DANYCH", dataOd: new Date("2025-12-11T00:00:00Z"), dataDo: new Date("2026-06-01T00:00:00Z") },
        // New TRC from decision
        { typ: "TRC_POBYT_Z_CUDZ", status: "BRAK_DANYCH", dataOd: new Date("2026-06-01T00:00:00Z"), dataDo: new Date("2029-06-01T00:00:00Z"), nrDecyzji: "WSC-II-I.6151.155880.2025" },
      ],
    });
    // New TRC is active → procedure is closed (dataDo in past)
    expect(result.status).toBe("aktualna");
    expect(result.activeBasis?.nrDecyzji).toBe("WSC-II-I.6151.155880.2025");
    expect(result.pendingProcedure).toBeUndefined(); // POBYT_NA_PRZEDLUZENIU dataDo in past → not pending
  });
});

// ============================================================================
// withComputedStatuses — Art. 108 extends OD_* types
// ============================================================================
describe("withComputedStatuses — Art. 108 for OD_* types", () => {
  it("Klimovich: OD_CZLONEK_RODZINY stays AKTYWNE when TRC expired + stempel filed in time", () => {
    // TRC_POBYT_Z_CUDZ expired 16.11.2026, OD_CZLONEK_RODZINY also expired 16.11.2026
    // Stempel from 11.12.2025 (before expiry) → Art. 108 extends both
    const bases = [
      {
        typ: "OD_CZLONEK_RODZINY", status: "BRAK_DANYCH" as string,
        dataOd: new Date("2023-11-16T00:00:00Z"), dataDo: new Date("2026-11-16T00:00:00Z"),
        dataZakPracy: null, rodzajUmowy: null, firma: null, stanowisko: null,
      },
    ];
    const residenceBases = [
      { typ: "POBYT_NA_PRZEDLUZENIU", dataOd: new Date("2025-12-11T00:00:00Z"), dataDo: null },
    ];
    const computed = withComputedStatuses(bases, residenceBases);
    expect(computed[0].status).toBe("AKTYWNE");
    expect((computed[0] as Record<string, unknown>)._extendedByArt108).toBe(true);
  });

  it("OD_UCHODZCA is not extended by art. 108 (indefinite, never expires)", () => {
    // Status uchodźcy has no dataDo — AKTYWNE by default, no need for art. 108
    const bases = [
      {
        typ: "OD_UCHODZCA", status: "BRAK_DANYCH" as string,
        dataOd: new Date("2023-10-26T00:00:00Z"), dataDo: null,
        dataZakPracy: null, rodzajUmowy: null, firma: null, stanowisko: null,
      },
    ];
    const computed = withComputedStatuses(bases);
    expect(computed[0].status).toBe("AKTYWNE");
    expect((computed[0] as Record<string, unknown>)._extendedByArt108).toBeUndefined();
  });

  it("application filed AFTER expiry → OD_CZLONEK_RODZINY stays WYGASLE", () => {
    const bases = [
      {
        typ: "OD_CZLONEK_RODZINY", status: "BRAK_DANYCH" as string,
        dataOd: new Date("2023-01-01T00:00:00Z"), dataDo: new Date("2025-06-01T00:00:00Z"),
        dataZakPracy: null, rodzajUmowy: null, firma: null, stanowisko: null,
      },
    ];
    // Stempel filed 2025-09-01, AFTER basis expired 2025-06-01 → no art. 108
    const residenceBases = [
      { typ: "POBYT_NA_PRZEDLUZENIU", dataOd: new Date("2025-09-01T00:00:00Z"), dataDo: null },
    ];
    const computed = withComputedStatuses(bases, residenceBases);
    expect(computed[0].status).toBe("WYGASLE");
    expect((computed[0] as Record<string, unknown>)._extendedByArt108).toBeUndefined();
  });
});

// ============================================================================
// Date handling — dateUTC() prevents timezone shift
// ============================================================================
describe("dateUTC — no timezone shift", () => {
  it("dateUTC('2024-01-09') creates Jan 9, not Jan 8", () => {
    const d = dateUTC("2024-01-09")!;
    expect(d.getUTCFullYear()).toBe(2024);
    expect(d.getUTCMonth()).toBe(0); // January = 0
    expect(d.getUTCDate()).toBe(9);
    expect(d.getUTCHours()).toBe(0);
    expect(d.getUTCMinutes()).toBe(0);
  });

  it("dateUTC preserves year boundary (31.12 / 01.01)", () => {
    const dec31 = dateUTC("2026-12-31")!;
    expect(dec31.getUTCDate()).toBe(31);
    expect(dec31.getUTCMonth()).toBe(11);

    const jan01 = dateUTC("2027-01-01")!;
    expect(jan01.getUTCDate()).toBe(1);
    expect(jan01.getUTCMonth()).toBe(0);
    expect(jan01.getUTCFullYear()).toBe(2027);
  });

  it("date created by dateUTC is never shifted when used in computeStatus", () => {
    // Simulate: Pona 06.06.1964 — must stay June 6, not June 5
    const birthDate = dateUTC("1964-06-06")!;
    expect(birthDate.getUTCDate()).toBe(6);

    // Simulate: TRC valid until 09.01.2027 — Kazmina
    const trcEnd = dateUTC("2027-01-09")!;
    const trcStart = dateUTC("2024-01-09")!;
    const status = computeStatus({
      status: "BRAK_DANYCH",
      dataOd: trcStart,
      dataDo: trcEnd,
    });
    expect(status).toBe("AKTYWNE"); // 2027-01-09 is still future
  });

  it("dateUTC returns null for empty/null input", () => {
    expect(dateUTC("")).toBeNull();
    expect(dateUTC("   ")).toBeNull();
  });
});
