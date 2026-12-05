import { describe, expect, it } from "vitest";
import { importRows, parseBackup, serializeBackup } from "../../data";
import { localParts } from "../../market/dates";
import { emptyData, type AppData, type RawTx } from "../../types";
import { easterSunday, isHoliday, nextBusinessDay, nominalDate, occurrences } from "../calendar";
import {
  closeRuns,
  createPlan,
  deletePlan,
  disputeCandidates,
  dueRuns,
  editPlan,
  estimateTx,
  isActive,
  isPaused,
  nextRun,
  pausePlan,
  planRuns,
  readPlans,
  reconcile,
  resolveDispute,
  resumePlan,
  runTxId,
  validAmount,
  type PlanRun,
} from "../plans";

const ISIN = "IE00BK5BQT80";
const NOW = new Date("2026-01-01T10:00:00Z");
const withPlan = (over: Partial<{ amount: string; day: number; start: string }> = {}, data: AppData = emptyData()) =>
  createPlan(data, { isin: ISIN, name: "ETF MUNDO", amount: over.amount ?? "50", day: over.day ?? 2, start: over.start ?? "2026-01-01" }, NOW, "plan-1");

/** Compra real como la que trae el CSV del bróker. */
const real = (id: string, date: string, amount = "-50.00", over: Partial<RawTx> = {}): RawTx => ({
  id,
  source: "tr",
  account: "Trade Republic",
  ts: `${date}T08:15:00.000Z`,
  date,
  op: "buy",
  recurring: true,
  sourceType: "BUY",
  name: "ETF MUNDO",
  description: "Savings plan execution",
  amount,
  fee: null,
  tax: null,
  currency: "EUR",
  balance: null,
  symbol: ISIN,
  shares: "1.49",
  price: "33.5",
  assetClass: "FUND",
  counterpartyName: "",
  counterpartyIban: "",
  mccCode: "",
  ...over,
});

/** Apunta las estimadas de lo que toca (como hace la app al abrirse) con un precio fijo. */
function runAll(data: AppData, today: string, price = "33.33"): AppData {
  const { due, covered } = dueRuns(data, today);
  const next = closeRuns(data, covered);
  return importRows(next, due.map((r) => estimateTx(r, price))).data;
}

describe("calendario", () => {
  it("Pascua y festivos de las bolsas", () => {
    expect(easterSunday(2024)).toBe("2024-03-31");
    expect(easterSunday(2025)).toBe("2025-04-20");
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    for (const d of ["2026-01-01", "2026-04-03", "2026-04-06", "2026-05-01", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-31"]) {
      expect(isHoliday(d), d).toBe(true);
    }
    expect(isHoliday("2026-05-25")).toBe(false); // Lunes de Pentecostés: se negocia
  });

  it("fines de semana y festivos pasan al siguiente día hábil", () => {
    expect(nextBusinessDay("2026-01-05")).toBe("2026-01-05"); // lunes
    expect(nextBusinessDay("2026-01-03")).toBe("2026-01-05"); // sábado
    expect(nextBusinessDay("2026-04-03")).toBe("2026-04-07"); // Viernes Santo → martes tras el Lunes de Pascua
    expect(nextBusinessDay("2026-12-24")).toBe("2026-12-28"); // Nochebuena, Navidad y fin de semana
    expect(nextBusinessDay("2026-12-31")).toBe("2027-01-04"); // Nochevieja, Año Nuevo y fin de semana
  });

  it("días 29, 30 y 31 en meses cortos: el último día del mes", () => {
    expect(nominalDate(2026, 2, 31)).toBe("2026-02-28");
    expect(nominalDate(2026, 2, 29)).toBe("2026-02-28");
    expect(nominalDate(2028, 2, 30)).toBe("2028-02-29"); // bisiesto
    expect(nominalDate(2026, 4, 31)).toBe("2026-04-30");
    expect(nominalDate(2026, 3, 31)).toBe("2026-03-31");
  });

  it("un año del día 31: cada mes una vez, movido al hábil", () => {
    const o = occurrences(31, "2026-01-01", "2026-12-31");
    expect(o.map((x) => `${x.key}>${x.date}`)).toEqual([
      "2026-01-31>2026-02-02",
      "2026-02-28>2026-03-02",
      "2026-03-31>2026-03-31",
      "2026-04-30>2026-04-30",
      "2026-05-31>2026-06-01",
      "2026-06-30>2026-06-30",
      "2026-07-31>2026-07-31",
      "2026-08-31>2026-08-31",
      "2026-09-30>2026-09-30",
      "2026-10-31>2026-11-02",
      "2026-11-30>2026-11-30",
      // 31 dic (festivo) → 4 ene 2027: fuera del tramo
    ]);
    // La del 31 de enero se compra el 2 de febrero, pero un plan creado (o reanudado) el 1 de febrero no
    // existía el 31: no cuenta. Y la del 30 de enero, pausado el 31, sí (se compró antes de pausarlo).
    expect(occurrences(31, "2026-02-01", "2026-02-10")).toEqual([]);
    expect(occurrences(30, "2026-01-01", "2026-01-31")).toEqual([{ key: "2026-01-30", date: "2026-01-30" }]);
    // Programada el sábado 28 de febrero y comprada el lunes 2 de marzo: si se pausó el domingo, no se compra
    expect(occurrences(28, "2026-02-01", "2026-03-01")).toEqual([]);
    expect(occurrences(28, "2026-02-01", "2026-03-02")).toEqual([{ key: "2026-02-28", date: "2026-03-02" }]);
  });

  it("cambio de hora: el día es el del móvil y la ejecución no se adelanta ni se pierde", () => {
    const plan = withPlan({ day: 29, start: "2026-03-01" });
    // 29 de marzo de 2026 (domingo, cambio a horario de verano) → lunes 30
    const madrid = (iso: string) => localParts(new Date(iso), "Europe/Madrid").iso;
    expect(dueRuns(plan, madrid("2026-03-29T21:30:00Z")).due).toEqual([]); // 23:30 del domingo
    expect(dueRuns(plan, madrid("2026-03-29T22:30:00Z")).due.map((r) => r.date)).toEqual(["2026-03-30"]); // 00:30 del lunes (UTC+2)
    // 25 de octubre (domingo, vuelta al horario de invierno), día 25 → lunes 26
    const oct = withPlan({ day: 25, start: "2026-10-01" });
    expect(dueRuns(oct, madrid("2026-10-25T22:30:00Z")).due).toEqual([]); // 23:30 del domingo (UTC+1)
    expect(dueRuns(oct, madrid("2026-10-25T23:30:00Z")).due.map((r) => r.date)).toEqual(["2026-10-26"]);
  });
});

describe("planes: ejecuciones y recuperación", () => {
  it("al abrir la app tras meses sin hacerlo se apuntan todas, una sola vez", () => {
    let d = withPlan();
    const due = dueRuns(d, "2026-04-10").due;
    expect(due.map((r) => r.date)).toEqual(["2026-01-02", "2026-02-02", "2026-03-02", "2026-04-02"]);
    d = runAll(d, "2026-04-10");
    expect(d.transactions.map((t) => t.id).sort()).toEqual([
      "plan:plan-1:2026-01-02",
      "plan:plan-1:2026-02-02",
      "plan:plan-1:2026-03-02",
      "plan:plan-1:2026-04-02",
    ]);
    // Abrirla otra vez (o dos procesos a la vez) no duplica nada
    expect(dueRuns(d, "2026-04-10").due).toEqual([]);
    const again = importRows(d, due.map((r) => estimateTx(r, "40")));
    expect(again.inserted).toBe(0);
  });

  it("la estimada: participaciones con el precio del día, 6 decimales, importe exacto", () => {
    const [run] = dueRuns(withPlan(), "2026-01-02").due;
    const t = estimateTx(run, "33.33");
    expect(t).toMatchObject({ id: "plan:plan-1:2026-01-02", source: "plan", op: "buy", amount: "-50.00", shares: "1.50015", price: "33.33", date: "2026-01-02" });
    expect(() => estimateTx(run, "0")).toThrow();
    expect(() => estimateTx(run, "-1")).toThrow();
  });

  it("si ya está la compra real (importaste antes de abrir la app), no se estima: se da por hecha", () => {
    let d = importRows(withPlan(), [real("tr-1", "2026-01-02"), real("tr-2", "2026-02-03")]).data;
    const r = dueRuns(d, "2026-02-10");
    expect(r.covered.map((x) => x.key)).toEqual(["2026-01-02", "2026-02-02"]);
    expect(r.due).toEqual([]);
    d = runAll(d, "2026-02-10");
    expect(d.transactions.filter((t) => t.source === "plan")).toEqual([]);
    expect(d.plans[0].closed).toEqual(["2026-01-02", "2026-02-02"]);
    // Una compra real del mismo día pero de otro importe no vale
    const other = importRows(withPlan(), [real("tr-x", "2026-01-02", "-75.00")]).data;
    expect(dueRuns(other, "2026-01-05").due.map((x) => x.key)).toEqual(["2026-01-02"]);
  });

  it("pausar y reanudar: lo de la pausa no se recupera; reanudar el mismo día no duplica", () => {
    let d = runAll(withPlan(), "2026-01-10");
    d = pausePlan(d, "plan-1", "2026-02-10");
    expect(isPaused(d.plans[0])).toBe(true);
    expect(nextRun(d.plans[0], "2026-02-10")).toBeNull();
    d = runAll(d, "2026-02-10"); // la del 2 de febrero sí tocaba
    d = resumePlan(d, "plan-1", "2026-04-05");
    expect(isActive(d.plans[0])).toBe(true);
    expect(nextRun(d.plans[0], "2026-04-05")).toBe("2026-05-04"); // 2 de mayo es sábado
    d = runAll(d, "2026-05-10");
    expect(d.transactions.map((t) => t.date).sort()).toEqual(["2026-01-02", "2026-02-02", "2026-05-04"]);
    // Pausar y reanudar el mismo día: la ejecución de ese día cuenta una vez
    let e = withPlan();
    e = resumePlan(pausePlan(e, "plan-1", "2026-03-02"), "plan-1", "2026-03-02");
    expect(planRuns(e.plans[0], "2026-03-02").filter((r) => r.key === "2026-03-02")).toHaveLength(1);
  });

  it("editar: desde hoy; lo ejecutado se queda con su importe", () => {
    let d = runAll(withPlan(), "2026-02-10");
    d = editPlan(d, "plan-1", { amount: "80", day: 20 }, "2026-02-10");
    d = runAll(d, "2026-03-25");
    const byDate = Object.fromEntries(d.transactions.map((t) => [t.date, t.amount]));
    expect(byDate).toEqual({ "2026-01-02": "-50.00", "2026-02-02": "-50.00", "2026-02-20": "-80.00", "2026-03-20": "-80.00" });
    // Editar un plan en pausa cambia lo que hará al reanudar
    let p = pausePlan(withPlan(), "plan-1", "2026-01-05");
    p = editPlan(p, "plan-1", { amount: "10", day: 16 }, "2026-01-06");
    p = resumePlan(p, "plan-1", "2026-01-07");
    expect(dueRuns(p, "2026-01-20").due.map((r) => `${r.date} ${r.amount}`)).toEqual(["2026-01-02 50.00", "2026-01-16 10.00"]);
  });

  it("borrar: no apunta más, conserva lo apuntado y descarta lo que esperaba precio", () => {
    let d = runAll(withPlan(), "2026-02-10");
    // La de marzo toca pero aún no hay precio; se borra el plan
    d = deletePlan(d, "plan-1", "2026-03-03", new Date("2026-03-03T10:00:00Z"));
    expect(d.plans[0].deletedAt).not.toBeNull();
    expect(dueRuns(d, "2026-06-30").due).toEqual([]);
    expect(d.transactions).toHaveLength(2);
    expect(() => editPlan(d, "plan-1", { amount: "10", day: 1 }, "2026-03-04")).toThrow();
  });

  it("validación de importe y día", () => {
    expect(validAmount("50")).toBe("50.00");
    expect(validAmount("12,5")).toBe("12.50");
    for (const bad of ["0", "0.99", "-5", "1.005", "abc", "1e3", "1000000.01", ""]) expect(validAmount(bad), bad).toBeNull();
    expect(() => withPlan({ day: 0 })).toThrow();
    expect(() => withPlan({ day: 32 })).toThrow();
    expect(() => withPlan({ amount: "0" })).toThrow();
    expect(() => createPlan(emptyData(), { isin: "XX0000000001", name: "Demo", amount: "5", day: 1, start: "2026-01-01" }, NOW, "plan-2")).toThrow();
  });
});

describe("cuadre con el CSV", () => {
  it("la real sustituye a la estimada; la que no casa (y el CSV cubría su fecha) queda para decidir", () => {
    let d = runAll(withPlan(), "2026-03-10"); // estimadas del 2 ene, 2 feb y 2 mar
    d = importRows(d, [real("tr-ene", "2026-01-05"), real("tr-feb-otro", "2026-02-03", "-49.00")]).data;
    const r = reconcile(d, [{ account: "Trade Republic", from: "2026-01-01", to: "2026-02-28" }]);
    expect(r.replaced).toBe(1);
    expect(r.disputed.map((x) => x.key)).toEqual(["2026-02-02"]);
    const ids = r.data.transactions.map((t) => t.id).sort();
    // Sin duplicados: la de enero es ya la real; la de marzo (fuera del archivo) sigue estimada
    expect(ids).toEqual(["plan:plan-1:2026-02-02", "plan:plan-1:2026-03-02", "tr-ene", "tr-feb-otro"].sort());
    expect(r.data.plans[0].closed).toContain("2026-01-02");
    expect(r.data.plans[0].disputed).toEqual(["2026-02-02"]);
    // Volver a importar lo mismo no cambia nada ni vuelve a avisar
    const again = reconcile(r.data, [{ account: "Trade Republic", from: "2026-01-01", to: "2026-02-28" }]);
    expect(again.replaced).toBe(0);
    expect(again.disputed).toEqual([]);
    // Y la app no vuelve a estimar la de enero
    expect(dueRuns(r.data, "2026-03-10").due).toEqual([]);
  });

  it("decides tú: mantenerla, quitarla o decir cuál es la real", () => {
    let d = runAll(withPlan(), "2026-02-10");
    d = importRows(d, [real("tr-feb", "2026-02-03", "-49.00")]).data;
    d = reconcile(d, [{ account: "Trade Republic", from: "2026-01-01", to: "2026-02-28" }]).data;
    expect(d.plans[0].disputed.sort()).toEqual(["2026-01-02", "2026-02-02"]);
    expect(disputeCandidates(d, "plan-1", "2026-02-02").map((t) => t.id)).toEqual(["tr-feb"]);
    d = resolveDispute(d, "plan-1", "2026-02-02", { realTxId: "tr-feb" });
    expect(d.transactions.some((t) => t.id === runTxId("plan-1", "2026-02-02"))).toBe(false);
    d = resolveDispute(d, "plan-1", "2026-01-02", "keep");
    expect(d.transactions.some((t) => t.id === runTxId("plan-1", "2026-01-02"))).toBe(true);
    expect(d.plans[0].disputed).toEqual([]);
    const dropped = resolveDispute(d, "plan-1", "2026-01-02", "drop");
    expect(dropped.transactions.filter((t) => t.source === "plan")).toEqual([]);
    // Quitada: no se vuelve a estimar
    expect(dueRuns(dropped, "2026-02-10").due).toEqual([]);
    expect(() => resolveDispute(d, "plan-1", "2026-01-02", { realTxId: "no-existe" })).toThrow();
  });

  it("dos planes del mismo valor e importe no se quedan con la misma compra real", () => {
    let d = withPlan();
    d = createPlan(d, { isin: ISIN, name: "ETF MUNDO", amount: "50", day: 3, start: "2026-01-01" }, NOW, "plan-2");
    d = importRows(d, [real("tr-1", "2026-01-02")]).data;
    const r = dueRuns(d, "2026-01-06");
    expect(r.covered).toHaveLength(1);
    expect(r.due).toHaveLength(1);
  });
});

describe("planes guardados y copias de seguridad", () => {
  it("se conservan con sus estimadas al exportar y restaurar", () => {
    const d = runAll(withPlan(), "2026-02-10");
    const back = parseBackup(serializeBackup(d));
    expect(back.plans).toEqual(d.plans);
    expect(back.transactions.map((t) => t.id).sort()).toEqual(d.transactions.map((t) => t.id).sort());
    expect(back.transactions.every((t) => t.category === "Inversión" || t.kind === "inversion")).toBe(true);
  });

  it("datos manipulados: lo inválido se descarta sin romper nada", () => {
    const ok = withPlan().plans[0];
    const plans = readPlans([
      ok,
      { ...ok, id: "<script>" },
      { ...ok, id: "plan-a", isin: "NO-ES-ISIN" },
      { ...ok, id: "plan-b", amount: "-50" },
      { ...ok, id: "plan-c", day: 0 },
      { ...ok, id: "plan-d", segments: [{ from: "2026-01-01", to: null, amount: "50", day: 2 }, { from: "2026-02-01", to: null, amount: "50", day: 2 }] },
      { ...ok, id: "plan-e", segments: [{ from: "2026-02-30", to: null, amount: "50", day: 2 }] },
      { ...ok, id: "plan-f", createdAt: "ayer" },
      { ...ok, id: "plan-g", name: "<img src=x onerror=alert(1)>", closed: ["2026-01-02", "no", 5], disputed: "x" },
      ok, // repetido
      null,
      "plan",
    ]);
    expect(plans.map((p) => p.id)).toEqual(["plan-1", "plan-g"]);
    expect(plans[1].name).toBe("<img src=x onerror=alert(1)>"); // texto: la interfaz lo escapa
    expect(plans[1].closed).toEqual(["2026-01-02"]);
    expect(plans[1].disputed).toEqual([]);
    expect(readPlans("no")).toEqual([]);
    expect(readPlans(Array.from({ length: 500 }, (_, i) => ({ ...ok, id: `plan-${i}` })))).toHaveLength(50);
  });
});

// Tipo usado arriba (evita importarlo solo para anotar)
export type { PlanRun };
