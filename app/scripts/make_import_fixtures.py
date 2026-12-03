#!/usr/bin/env python3
"""
Genera los ficheros de ejemplo de CaixaBank para los tests del importador. Datos INVENTADOS de principio a fin:
el IBAN usa una oficina inexistente (9999) y los nombres son ficticios. Nunca se usa un export real.

Imitan la estructura del export de CaixaBank Now («Movimientos_cuenta_XXXXXXX.xls»): título con el IBAN,
«Importes expresados en euros», cabecera Fecha | Fecha valor | Movimiento | Más datos | Importe | Saldo y un
movimiento por fila, el más reciente primero, con fechas e importes como celdas numéricas de Excel. Los mismos
movimientos se escriben también como Norma 43 (cuaderno 43 de la AEB, Latin-1 y CRLF), para probar que el
mismo extracto en dos formatos no se duplica.

Uso (solo hace falta para regenerarlos):  pip install xlwt  &&  python3 app/scripts/make_import_fixtures.py
"""
import datetime as dt
from decimal import Decimal
from pathlib import Path

import xlwt

OUT = Path(__file__).resolve().parent.parent / "src" / "core" / "import" / "__tests__" / "fixtures"

ENTITY, OFFICE, NUMBER = "2100", "9999", "0000123456"  # entidad 2100 (CaixaBank), oficina 9999 (no existe)


def ccc_digit(ten: str) -> int:
    d = 11 - sum(int(c) * w for c, w in zip(ten, (1, 2, 4, 8, 5, 10, 9, 7, 3, 6))) % 11
    return 0 if d == 11 else 1 if d == 10 else d


def iban(country: str, bban: str) -> str:
    digits = "".join(str(int(c, 36)) for c in bban + country + "00")
    return f"{country}{98 - int(digits) % 97:02d}{bban}"


DC = f"{ccc_digit('00' + ENTITY + OFFICE)}{ccc_digit(NUMBER)}"
IBAN = iban("ES", ENTITY + OFFICE + DC + NUMBER)
TITLE = f"Movimientos de la cuenta {' '.join(IBAN[i:i + 4] for i in range(0, 24, 4))} (CCC: {ENTITY} {OFFICE} {DC} {NUMBER})"
HOLDER = "LAURA EJEMPLO PRUEBA"
OPENING = Decimal("1250.00")

# Del más antiguo al más reciente: (fecha, concepto, más datos, importe)
MOVES = [
    ("2026-11-02", "TRANSFER INMEDIATA", "EMPRESA EJEMPLO SL", "1500.00"),
    ("2026-11-03", "CRV*SUPERMERCADO EL PINO", "", "-54.37"),
    ("2026-11-03", "RECIBO LUZ", "ELECTRICA DEMO SA", "-61.20"),
    ("2026-11-05", "BIZUM", "PEDRO PEÑA PRUEBA", "-15.00"),
    ("2026-11-07", "Glovo GLOVO TST1A", "", "-23.90"),
    ("2026-11-10", "NETFLIX.COM", "", "-13.99"),
    ("2026-11-12", "Tarjeta", HOLDER, "-50.00"),
    ("2026-11-15", "REINTEGRO CAJERO", "", "-40.00"),
    ("2026-11-18", "CRV*FARMACIA CENTRAL", "", "-12.45"),
    ("2026-11-20", "TRANSFER INMEDIATA", HOLDER, "200.00"),
    ("2026-11-24", "WWW.AMAZON", "", "-35.50"),
    ("2026-11-24", "DEVOLUCION WWW.AMAZON", "", "35.50"),
    ("2026-11-28", "COMISION MANTENIMIENTO", "", "-6.00"),
    ("2026-11-30", "ABONO INTERESES", "", "0.37"),
    ("2026-11-30", "RETENCION IRPF", "", "-0.07"),
]


def rows_newest_first():
    balance = OPENING
    out = []
    for date, concept, more, amount in MOVES:
        balance += Decimal(amount)
        out.append((dt.date.fromisoformat(date), concept, more, Decimal(amount), balance))
    return list(reversed(out))


def write_xls(path: Path) -> None:
    wb = xlwt.Workbook(encoding="utf-8")
    ws = wb.add_sheet("Movimientos")
    date_fmt = xlwt.easyxf(num_format_str="dd/MM/yyyy")
    money_fmt = xlwt.easyxf(num_format_str="#,##0.00")
    ws.write(0, 0, TITLE)
    ws.write(1, 0, "Importes expresados en euros")
    for c, h in enumerate(["Fecha", "Fecha valor", "Movimiento", "Más datos", "Importe", "Saldo"]):
        ws.write(2, c, h)
    for r, (date, concept, more, amount, balance) in enumerate(rows_newest_first(), start=3):
        ws.write(r, 0, date, date_fmt)
        ws.write(r, 1, date, date_fmt)
        ws.write(r, 2, concept)
        if more:
            ws.write(r, 3, more)
        ws.write(r, 4, float(amount), money_fmt)
        ws.write(r, 5, float(balance), money_fmt)
    wb.save(str(path))


def spanish(d: Decimal) -> str:
    s = f"{d:,.2f}"  # 1,234.56
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def write_csv(path: Path) -> None:
    lines = [f"{TITLE};;;;;", "Importes expresados en euros;;;;;", "Fecha;Fecha valor;Movimiento;Más datos;Importe;Saldo"]
    for date, concept, more, amount, balance in rows_newest_first():
        d = date.strftime("%d/%m/%Y")
        lines.append(f"{d};{d};{concept};{more};{spanish(amount)};{spanish(balance)}")
    # Windows-1252 y CRLF, como suelen exportar los bancos españoles
    path.write_bytes(("\r\n".join(lines) + "\r\n").encode("cp1252"))


# Concepto común de la Norma 43 (anexo del cuaderno) para cada movimiento
COMMON = {
    "TRANSFER INMEDIATA": "04", "BIZUM": "04", "RECIBO LUZ": "03", "REINTEGRO CAJERO": "11", "Tarjeta": "99",
    "COMISION MANTENIMIENTO": "17", "ABONO INTERESES": "17", "RETENCION IRPF": "17",
}


def write_n43(path: Path) -> None:
    yymmdd = lambda d: d.strftime("%y%m%d")
    cents = lambda d: f"{int(abs(d) * 100):014d}"
    sign = lambda d: "1" if d < 0 else "2"
    moves = list(reversed(rows_newest_first()))
    lines = [
        f"11{ENTITY}{OFFICE}{NUMBER}{yymmdd(moves[0][0])}{yymmdd(moves[-1][0])}{sign(OPENING)}{cents(OPENING)}9783"
        f"{HOLDER:<26.26}   "
    ]
    for date, concept, more, amount, _ in moves:
        common = COMMON.get(concept, "12")  # el resto son pagos con tarjeta
        lines.append(f"22    {OFFICE}{yymmdd(date)}{yymmdd(date)}{common}001{sign(amount)}{cents(amount)}{'0' * 22}{' ' * 16}")
        lines.append(f"2301{concept[:38]:<38}{more[:38]:<38}")
    debits = [m[3] for m in moves if m[3] < 0]
    credits = [m[3] for m in moves if m[3] >= 0]
    final = moves[-1][4]
    lines.append(
        f"33{ENTITY}{OFFICE}{NUMBER}{len(debits):05d}{cents(sum(debits))}{len(credits):05d}{cents(sum(credits))}"
        f"{sign(final)}{cents(final)}978    "
    )
    lines.append(f"88{'9' * 18}{len(lines):06d}{' ' * 54}")
    assert all(len(line) == 80 for line in lines), "cada registro tiene 80 caracteres"
    path.write_bytes(("\r\n".join(lines) + "\r\n").encode("latin-1"))


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    write_xls(OUT / "caixabank-ejemplo.xls")
    write_csv(OUT / "caixabank-ejemplo.csv")
    write_n43(OUT / "caixabank-ejemplo.n43")
    print(f"IBAN de ejemplo: {IBAN}")
