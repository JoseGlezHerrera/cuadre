/**
 * Planes de inversión en marcha: al abrir la app, al volver a ella y tras cada cambio, apunta las compras que
 * tocaban (también las de los días en que no abriste la app) con el precio de su día, y da por hechas las que
 * ya llegaron de verdad en un CSV. Sin precio de ese día (cotizaciones apagadas, sin conexión, sin cuota), la
 * compra queda pendiente y se ve en Cartera, donde puedes poner el precio a mano.
 */
import { computed, shallowRef } from "vue";
import { deviceIsoDate } from "./core/market/dates";
import { dueRuns, type PlanRun } from "./core/plans/plans";
import { dayPriceKey, market, type Market } from "./market";
import { store } from "./store";

export function createPlans(deps: { market: Pick<Market, "pricesOn">; store: Pick<typeof store, "data" | "loadStatus" | "applyPlanRuns">; today: () => string }) {
  const pending = shallowRef<PlanRun[]>([]);
  let running: Promise<void> | null = null;
  let again = false;

  async function once() {
    if (deps.store.loadStatus.value === "corrupt") return;
    const today = deps.today();
    const { due, covered } = dueRuns(deps.store.data.value, today);
    let priced: { run: PlanRun; price: string }[] = [];
    if (due.length) {
      const prices = await deps.market.pricesOn(due.map((r) => ({ isin: r.isin, date: r.date })));
      priced = due.flatMap((run) => {
        const p = prices.get(dayPriceKey(run.isin, run.date));
        return p ? [{ run, price: p.priceEur }] : [];
      });
    }
    if (covered.length || priced.length) await deps.store.applyPlanRuns(covered, priced);
    pending.value = dueRuns(deps.store.data.value, today).due;
  }

  /** Apunta lo que toca. Si ya está en marcha, se repite una vez al acabar (algo cambió mientras tanto). */
  function process(): Promise<void> {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        try {
          await once();
        } catch {
          /* se reintentará al volver a la app o con el siguiente cambio */
        }
      } while (again);
    })().finally(() => {
      running = null;
    });
    return running;
  }

  /** Compra de un plan con el precio que pones tú (cuando no hay cotización de ese día). */
  async function setManualPrice(run: PlanRun, price: string) {
    await deps.store.applyPlanRuns([], [{ run, price, manual: true }]);
    pending.value = dueRuns(deps.store.data.value, deps.today()).due;
  }

  return { pending: computed(() => pending.value), process, setManualPrice };
}

export const plans = createPlans({ market, store, today: () => deviceIsoDate(new Date()) });
