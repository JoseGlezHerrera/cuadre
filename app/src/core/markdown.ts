/**
 * Markdown mínimo y seguro para textos propios (política de privacidad): títulos, párrafos, listas,
 * separadores, negrita, cursiva y enlaces. Produce una estructura de datos que la vista pinta con
 * nodos normales de Vue (nunca HTML crudo), y solo admite enlaces https: y mailto:.
 */
export type Inline =
  | { t: "text"; v: string }
  | { t: "b"; v: string }
  | { t: "i"; v: string }
  | { t: "a"; v: string; href: string };

export type Block =
  | { type: "h1" | "h2" | "h3" | "p"; inline: Inline[] }
  | { type: "ul"; items: Inline[][] }
  | { type: "hr" };

const SAFE_HREF = /^(https:\/\/[^\s<>"']+|mailto:[^\s<>"']+)$/i;

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w*])_(.+?)_(?![\w])|(?<![\w*])\*(?!\s)(.+?)\*(?![\w*])|(https:\/\/[^\s<>()]+[^\s<>().,;:])|([\w.+-]+@[\w-]+\.[\w.-]+[a-z])/gi;
  let last = 0;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m.index > last) out.push({ t: "text", v: src.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ t: "b", v: m[1] });
    else if (m[2] !== undefined) {
      const href = m[3];
      out.push(SAFE_HREF.test(href) ? { t: "a", v: m[2], href } : { t: "text", v: m[2] });
    } else if (m[4] !== undefined) out.push({ t: "i", v: m[4] });
    else if (m[5] !== undefined) out.push({ t: "i", v: m[5] });
    else if (m[6] !== undefined) out.push({ t: "a", v: m[6], href: m[6] });
    else if (m[7] !== undefined) out.push({ t: "a", v: m[7], href: `mailto:${m[7]}` });
    last = re.lastIndex;
  }
  if (last < src.length) out.push({ t: "text", v: src.slice(last) });
  return out;
}

export function parseMarkdown(md: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: Inline[][] | null = null;
  const flushPara = () => {
    if (para.length) blocks.push({ type: "p", inline: parseInline(para.join(" ")) });
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push({ type: "ul", items: list });
    list = null;
  };
  for (const raw of md.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      flushPara();
      flushList();
      blocks.push({ type: (["h1", "h2", "h3"] as const)[h[1].length - 1], inline: parseInline(h[2]) });
    } else if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      flushPara();
      flushList();
      blocks.push({ type: "hr" });
    } else if (/^\s*[-*]\s+/.test(line)) {
      flushPara();
      (list ??= []).push(parseInline(line.replace(/^\s*[-*]\s+/, "")));
    } else if (!line.trim()) {
      flushPara();
      flushList();
    } else {
      flushList();
      para.push(line.trim());
    }
  }
  flushPara();
  flushList();
  return blocks;
}
