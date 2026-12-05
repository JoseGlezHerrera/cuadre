import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyData } from "./core/types";
import { emptyMarketSettings } from "./core/market/types";

const files = new Map<string, string>();
let failWrites = false;
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.mock("@capacitor/filesystem", () => ({
  Directory: { Data: "DATA", Cache: "CACHE" },
  Encoding: { UTF8: "utf8" },
  Filesystem: {
    readFile: async ({ path }: { path: string }) => {
      if (!files.has(path)) throw new Error("not found");
      return { data: files.get(path)! };
    },
    writeFile: async ({ path, data }: { path: string; data: string }) => {
      if (failWrites) {
        files.set(path, data.slice(0, 10)); // escritura cortada a medias
        throw new Error("killed");
      }
      files.set(path, data);
      return { uri: path };
    },
    deleteFile: async ({ path }: { path: string }) => void files.delete(path),
    stat: async ({ path }: { path: string }) => {
      if (!files.has(path)) throw new Error("not found");
      return { type: "file", size: files.get(path)!.length };
    },
  },
}));

const withPrice = (n: number) => ({
  ...emptyData(),
  settings: { ownIbans: [`ES${n}`], ownNames: [], reviewedAccounts: true, sellFee: "1", importProfiles: [], accountPrefs: [], market: emptyMarketSettings() },
});

describe("storage A/B", () => {
  beforeEach(() => {
    files.clear();
    failWrites = false;
    vi.resetModules();
  });

  it("sin datos devuelve vacío y estado «empty»", async () => {
    const s = await import("./storage");
    expect(await s.loadData()).toEqual({ data: emptyData(), status: "empty" });
  });

  it("alterna ranuras y carga la más reciente", async () => {
    const s = await import("./storage");
    await s.loadData();
    await s.saveData(withPrice(1));
    await s.saveData(withPrice(2));
    await s.saveData(withPrice(3));
    expect([...files.keys()].sort()).toEqual(["data-a.json", "data-b.json"]);
    vi.resetModules();
    const s2 = await import("./storage");
    const r = await s2.loadData();
    expect(r.status).toBe("ok");
    expect(r.data.settings.ownIbans).toEqual(["ES3"]);
  });

  it("si una escritura se corta, se recupera la versión anterior", async () => {
    const s = await import("./storage");
    await s.loadData();
    await s.saveData(withPrice(1));
    await s.saveData(withPrice(2));
    failWrites = true;
    await expect(s.saveData(withPrice(3))).rejects.toThrow();
    vi.resetModules();
    const s2 = await import("./storage");
    const r = await s2.loadData();
    expect(r.status).toBe("recovered");
    expect(r.data.settings.ownIbans).toEqual(["ES2"]);
  });

  it("un archivo manipulado no entra y se informa como ilegible (nunca como app vacía)", async () => {
    files.set("data-a.json", '{"seq":99,"data":{"version":1,"transactions":[{"id":"<x>"}]}}');
    const s = await import("./storage");
    expect(await s.loadData()).toEqual({ data: emptyData(), status: "corrupt" });
  });
  it("basura binaria también es «corrupt»", async () => {
    files.set("data-b.json", "\u0000\u0001PK\u0003");
    const s = await import("./storage");
    expect((await s.loadData()).status).toBe("corrupt");
  });

  it("borrar elimina ambas ranuras", async () => {
    const s = await import("./storage");
    await s.loadData();
    await s.saveData(withPrice(1));
    await s.saveData(withPrice(2));
    await s.wipeData();
    expect(files.size).toBe(0);
  });
});
