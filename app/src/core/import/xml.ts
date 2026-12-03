/**
 * Lector de XML mínimo y por eventos, para las partes de un .xlsx. No es un parser general: no hay DTD
 * (un <!DOCTYPE> se rechaza, así no caben entidades externas ni «billion laughs»), solo las cinco entidades
 * de XML y las numéricas, y los nombres se comparan sin prefijo de espacio de nombres («x:row» = «row»).
 */
import { ImportError } from "./bytes";

const damaged = () => new ImportError("El archivo de Excel está dañado o no se puede leer.");
const MAX_TAG = 64 * 1024;

export interface XmlHandler {
  open?(name: string, attrs: Record<string, string>): void;
  close?(name: string): void;
  text?(text: string): void;
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,4});/g, (m, e: string) => {
    if (e[0] !== "#") return ENTITIES[e] ?? m;
    const code = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
  });
}

const local = (name: string) => {
  const i = name.indexOf(":");
  return i < 0 ? name : name.slice(i + 1);
};

const ATTR_RE = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Recorre el XML llamando a open/close/text. Lanza ImportError si está mal formado. */
export function scanXml(s: string, h: XmlHandler): void {
  let pos = 0;
  const n = s.length;
  while (pos < n) {
    const lt = s.indexOf("<", pos);
    if (lt < 0) {
      if (h.text && pos < n) h.text(decodeEntities(s.slice(pos)));
      return;
    }
    if (lt > pos && h.text) h.text(decodeEntities(s.slice(pos, lt)));
    if (s.startsWith("<!--", lt)) {
      const end = s.indexOf("-->", lt + 4);
      if (end < 0) throw damaged();
      pos = end + 3;
      continue;
    }
    if (s.startsWith("<![CDATA[", lt)) {
      const end = s.indexOf("]]>", lt + 9);
      if (end < 0) throw damaged();
      if (h.text) h.text(s.slice(lt + 9, end));
      pos = end + 3;
      continue;
    }
    if (s.startsWith("<?", lt)) {
      const end = s.indexOf("?>", lt + 2);
      if (end < 0) throw damaged();
      pos = end + 2;
      continue;
    }
    if (s.startsWith("<!", lt)) throw damaged(); // DOCTYPE y compañía: un .xlsx nunca los lleva
    // Fin de la etiqueta, sin confundir un «>» dentro de un atributo entre comillas
    let i = lt + 1;
    let quote = "";
    for (; i < n; i++) {
      const c = s[i];
      if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
      if (i - lt > MAX_TAG) throw damaged();
    }
    if (i >= n) throw damaged();
    const body = s.slice(lt + 1, i);
    pos = i + 1;
    if (body[0] === "/") {
      h.close?.(local(body.slice(1).trim()));
      continue;
    }
    const selfClosing = body.endsWith("/");
    const inner = selfClosing ? body.slice(0, -1) : body;
    const m = /^([^\s/>]+)/.exec(inner);
    if (!m) throw damaged();
    const name = local(m[1]);
    if (h.open) {
      const attrs: Record<string, string> = Object.create(null);
      ATTR_RE.lastIndex = m[1].length;
      for (let a = ATTR_RE.exec(inner); a; a = ATTR_RE.exec(inner)) attrs[local(a[1])] = decodeEntities(a[2] ?? a[3] ?? "");
      h.open(name, attrs);
    }
    if (selfClosing) h.close?.(name);
  }
}
