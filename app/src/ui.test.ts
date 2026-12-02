import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown } from "./core/markdown";
import { fmt, fmtSigned, splitEur, tabFromHash } from "./ui";

describe("rutas por hash", () => {
  it("acepta las secciones y cae en resumen ante cualquier otra cosa", () => {
    expect(tabFromHash("#/cartera")).toBe("cartera");
    expect(tabFromHash("#RENTA")).toBe("renta");
    expect(tabFromHash("#/%61justes")).toBe("ajustes");
    expect(tabFromHash("")).toBe("resumen");
    expect(tabFromHash("#/../../etc/passwd")).toBe("resumen");
    expect(tabFromHash("#/<script>alert(1)</script>")).toBe("resumen");
  });
  it("no revienta con %-codificación inválida", () => {
    expect(tabFromHash("#/%E0%A4%A")).toBe("resumen");
    expect(tabFromHash("#/%")).toBe("resumen");
  });
});

describe("formato", () => {
  it("nunca muestra -0,00 ni NaN", () => {
    expect(fmt(-0)).toBe(fmt(0));
    expect(fmt(-0.001)).toBe(fmt(0));
    expect(fmt(Number.NaN)).toBe("—");
    expect(fmt(Infinity)).toBe("—");
    expect(fmtSigned(0)).not.toMatch(/[+-]/);
  });
  it("separa entero y decimales para las cifras grandes", () => {
    expect(splitEur(-1234.5)).toEqual({ sign: "−", int: "1234", dec: "50" });
    expect(splitEur(12345.678).int).toBe("12.345");
  });
});

describe("markdown seguro", () => {
  it("solo enlaza https y mailto", () => {
    const i = parseInline("[mal](javascript:alert(1)) [bien](https://x.org) y mail@ejemplo.es");
    expect(i.filter((x) => x.t === "a").map((x) => (x as { href: string }).href)).toEqual([
      "https://x.org",
      "mailto:mail@ejemplo.es",
    ]);
    expect(i.find((x) => x.v === "mal")?.t).toBe("text");
  });
  it("no interpreta HTML: queda como texto", () => {
    const b = parseMarkdown("# T\n\n<img src=x onerror=alert(1)>\n\n- **a** _b_");
    expect(b[1]).toEqual({ type: "p", inline: [{ t: "text", v: "<img src=x onerror=alert(1)>" }] });
    expect(b[2]).toEqual({ type: "ul", items: [[{ t: "b", v: "a" }, { t: "text", v: " " }, { t: "i", v: "b" }]] });
  });
  it("la política de privacidad se parsea con títulos, listas y enlaces", () => {
    const md = "# Política\n\n_fecha_\n\n## Resumen\n\nTexto con **negrita** y contacto: a@b.es\n\n---\n\n- uno\n- dos";
    const b = parseMarkdown(md);
    expect(b.map((x) => x.type)).toEqual(["h1", "p", "h2", "p", "hr", "ul"]);
  });
});
