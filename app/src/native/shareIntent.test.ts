import { describe, expect, it } from "vitest";
import { MAX_FILE_BYTES } from "../core/import/bytes";
import { decodeSharedFile } from "./shareIntent";

const b64 = (s: string) => btoa(s);

describe("archivo recibido por «Compartir»", () => {
  it("decodifica los bytes tal cual (la codificación del texto la decide el importador)", () => {
    const f = decodeSharedFile({ name: "Movimientos.xls", mimeType: "application/vnd.ms-excel", data: b64("\xd0\xcf\x11\xe0") });
    expect(f.name).toBe("Movimientos.xls");
    expect([...f.bytes]).toEqual([0xd0, 0xcf, 0x11, 0xe0]);
  });

  it("solo el nombre, sin rutas ni caracteres de control", () => {
    expect(decodeSharedFile({ name: "../../data/evil‮.csv", data: "" }).name).toBe("evil .csv");
    expect(decodeSharedFile({ name: "", data: "" }).name).toBe("archivo-compartido");
    expect(decodeSharedFile({ data: "" }).name).toBe("archivo-compartido");
  });

  it("rechaza lo que no es base64 válido o pasa del límite, sin intentar decodificarlo", () => {
    for (const bad of [null, {}, { data: 42 }, { data: "no es base64!" }, { data: "abc" }]) {
      expect(() => decodeSharedFile(bad)).toThrow(/No se pudo leer/);
    }
    const huge = "A".repeat((Math.ceil(MAX_FILE_BYTES / 3) + 1) * 4);
    expect(() => decodeSharedFile({ data: huge })).toThrow(/10 MB/);
  });
});
