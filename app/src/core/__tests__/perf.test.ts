import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parseTrCsv } from "../import/tr";
import { importRows } from "../data";
import { detectSubscriptions, monthSummary, portfolioView, taxReport } from "../reports";
import { emptyData } from "../types";

// Un histórico grande (≈ 50.000 movimientos, varios MB) debe procesarse en tiempo razonable en un móvil
it("rendimiento con 50.000 movimientos", () => {
  const header = readFileSync(join(__dirname, "fixtures", "sample.csv"), "utf8").split("\n")[0];
  const lines = [header];
  for (let i = 0; i < 50_000; i++) {
    const d = new Date(Date.UTC(2020, 0, 1) + i * 3_600_000 * 3).toISOString();
    const day = d.slice(0, 10);
    if (i % 50 === 0) {
      lines.push(`"${d}","${day}","DEFAULT","TRADING","BUY","STOCK","ACME","US0000000001","1.5","10.25","-15.38","-1.00","","EUR","","","","Buy","b-${i}","","","",""`);
    } else if (i % 77 === 0) {
      lines.push(`"${d}","${day}","DEFAULT","TRADING","SELL","STOCK","ACME","US0000000001","1","12","12.00","-1.00","","EUR","","","","Sell","s-${i}","","","",""`);
    } else {
      lines.push(`"${d}","${day}","DEFAULT","CASH","CARD_TRANSACTION","","COMERCIO ${i % 300}","","","","-${(i % 97) + 0.5}","","","EUR","","","","x","c-${i}","","","","5411"`);
    }
  }
  const text = lines.join("\n");
  const t0 = performance.now();
  const parsed = parseTrCsv(text);
  const data = importRows(emptyData(), parsed.rows).data;
  const t1 = performance.now();
  monthSummary(data.transactions, "2021-06");
  detectSubscriptions(data.transactions);
  portfolioView(data.transactions, []);
  taxReport(data.transactions, 2021);
  const t2 = performance.now();
  console.log(`MB=${(text.length / 1e6).toFixed(1)} parse+import=${(t1 - t0).toFixed(0)}ms reports=${(t2 - t1).toFixed(0)}ms`);
  expect(parsed.invalidCount).toBe(0);
  expect(data.transactions).toHaveLength(50_000);
  expect(t1 - t0).toBeLessThan(5000);
  expect(t2 - t1).toBeLessThan(3000);
});
