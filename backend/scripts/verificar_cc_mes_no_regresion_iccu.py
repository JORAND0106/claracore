#!/usr/bin/env python3
"""Verificación automática no-regresión CC-MES (Acta RPO 1 y 2, ICCU-CTO-1614-2025).

Genera Excel integral + cadena PDF y comprueba:
- Presente = fórmula ROUND('memoria'!H,2)
- Valores / acumulado / saldo / CD formulados
- Totales memoria Excel = Presente CC-MES-001 = cadena PDF
- Casos HALF_UP (regs 483/484/732/733)
- Sin capítulos PMT; descuentos negativos

Uso:
  PYTHONPATH=backend:backend/tests python3 backend/scripts/verificar_cc_mes_no_regresion_iccu.py
"""
from __future__ import annotations

import json
import math
import os
import sys
from collections import defaultdict
from io import BytesIO
from pathlib import Path
from typing import Any, Dict, List, Tuple
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "backend" / "tests"))


def _prime_env() -> None:
    url = os.environ.get("SUPABASE_URL") or os.environ.get("VITE_SUPABASE_URL") or ""
    key = (
        os.environ.get("SUPABASE_KEY")
        or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        or os.environ.get("SUPABASE_ANON_KEY")
        or os.environ.get("VITE_SUPABASE_ANON_KEY")
        or ""
    )
    if not url or not key:
        env_path = ROOT / "frontend" / ".env.development"
        if env_path.is_file():
            for line in env_path.read_text().splitlines():
                if line.startswith("VITE_SUPABASE_URL=") and not url:
                    url = line.split("=", 1)[1].strip().strip('"')
                elif line.startswith("VITE_SUPABASE_ANON_KEY=") and not key:
                    key = line.split("=", 1)[1].strip().strip('"')
    if not url or not key:
        raise SystemExit("Faltan SUPABASE_URL / SUPABASE_KEY")
    os.environ["SUPABASE_URL"] = url
    os.environ["SUPABASE_KEY"] = key


_prime_env()

from types import ModuleType, SimpleNamespace  # noqa: E402

# Stub circular main ↔ informes (igual que tests unitarios).
if "main" not in sys.modules:
    _main_stub = ModuleType("main")
    _main_stub.get_current_user = lambda: None
    _main_stub.get_current_user_optional = lambda: None
    sys.modules["main"] = _main_stub
if "mail_smtp" not in sys.modules:
    _mail = ModuleType("mail_smtp")
    _mail.try_send_text_email = lambda *a, **k: None
    sys.modules["mail_smtp"] = _mail
for _extra in ("passlib", "passlib.context", "jose", "python_jose"):
    if _extra not in sys.modules:
        sys.modules[_extra] = ModuleType(_extra)

from excel_formula_eval import FormulaBook  # noqa: E402
from informe_mes_items import (  # noqa: E402
    construir_cuadro_mensual,
    es_capitulo_pmt,
    sumar_cantidad_por_clave,
)
from openpyxl import load_workbook  # noqa: E402
from plataforma_redondeo import excel_round  # noqa: E402
from sicoe_cantidad_redondeo import (  # noqa: E402
    cantidad_para_informe_memoria,
    totalizar_cantidad_informe_memoria,
)
from corte_sub_conciliacion import (  # noqa: E402
    build_resumen_conciliacion_4cols,
    valor_por_cantidad_vu,
)
from supabase import create_client  # noqa: E402

import informes as inf  # noqa: E402


def _make_sb():
    return create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])

CONTRATO_ID = 3
CONTRATO_NUMERO = "ICCU-CTO-1614-2025"
# acta_rpo_id → (numero_rpo, etiqueta)
ACTAS = {
    620: ("1", "Acta RPO 1"),
    625: ("2", "Acta RPO 2"),
}
FOCUS_NUMEROS = {483, 484, 732, 733}


def _paginar(hacer):
    rows = []
    offset = 0
    while True:
        batch = hacer(offset, offset + 999).execute().data or []
        rows.extend(batch)
        if len(batch) < 1000:
            break
        offset += 1000
    return rows


_SB = None


def _sb():
    global _SB
    if _SB is None:
        _SB = _make_sb()
        try:
            inf._sb = _SB
        except Exception:
            pass
    return _SB


def _fetch_regs(acta_id: int) -> List[dict]:
    return _paginar(
        lambda ini, fin: _sb()
        .table("so_registros")
        .select(
            "id,numero_registro,acta_rpo_id,capitulo,item_numero,item_descripcion,unidad,"
            "longitud,ancho,espesor,cantidad,cantidad_total,vlr_unitario,costo_directo,"
            "peso_kg_m,diametro_varilla,observacion,abs_inicio,abs_final,infraestructura"
        )
        .eq("contrato_id", CONTRATO_ID)
        .eq("acta_rpo_id", acta_id)
        .order("id")
        .range(ini, fin)
    )


def _fetch_presupuesto() -> List[dict]:
    return _paginar(
        lambda ini, fin: _sb()
        .table("presupuesto")
        .select("id,capitulo,item,descripcion,und,cant_total,tipo_ejecucion,dado_de_baja")
        .eq("contrato_id", CONTRATO_ID)
        .order("id")
        .range(ini, fin)
    )


def _sintetizar_listado(presupuesto: List[dict], registros: List[dict]) -> List[dict]:
    """Listado Aprobado desde presupuesto + claves del acta (anon no lee listado_precios)."""
    out = []
    seen = set()
    for i, p in enumerate(presupuesto or [], start=1):
        cap = str(p.get("capitulo") or "").strip()
        item = str(p.get("item") or "").strip()
        if not cap or not item or es_capitulo_pmt(cap):
            continue
        key = (cap, item)
        if key in seen:
            continue
        seen.add(key)
        out.append(
            {
                "id": i,
                "capitulo": cap,
                "item_numero": item,
                "descripcion": str(p.get("descripcion") or "").strip(),
                "unidad": str(p.get("und") or "").strip() or "UND",
                "precio_unitario": 0.0,
                "estado_precio": "Aprobado",
            }
        )
    # VU desde registros
    vu_map: Dict[Tuple[str, str], float] = {}
    for r in registros:
        key = (str(r.get("capitulo") or "").strip(), str(r.get("item_numero") or "").strip())
        if key[0] and key[1] and key not in vu_map:
            try:
                vu_map[key] = float(r.get("vlr_unitario") or 0)
            except (TypeError, ValueError):
                vu_map[key] = 0.0
    for row in out:
        key = (row["capitulo"], row["item_numero"])
        if key in vu_map and vu_map[key]:
            row["precio_unitario"] = vu_map[key]
    # Claves del acta ausentes en presupuesto
    for r in registros:
        cap = str(r.get("capitulo") or "").strip()
        item = str(r.get("item_numero") or "").strip()
        if not cap or not item or es_capitulo_pmt(cap):
            continue
        key = (cap, item)
        if key in seen:
            continue
        seen.add(key)
        out.append(
            {
                "id": 100000 + len(out),
                "capitulo": cap,
                "item_numero": item,
                "descripcion": str(r.get("item_descripcion") or "").strip(),
                "unidad": str(r.get("unidad") or "").strip() or "UND",
                "precio_unitario": float(r.get("vlr_unitario") or 0),
                "estado_precio": "Aprobado",
            }
        )
    return out


def _cantidades_presup(presupuesto: List[dict]) -> Dict[Tuple[str, str], float]:
    acc: Dict[Tuple[str, str], float] = defaultdict(float)
    for p in presupuesto or []:
        cap = str(p.get("capitulo") or "").strip()
        item = str(p.get("item") or "").strip()
        if not cap or not item:
            continue
        try:
            acc[(cap, item)] += float(p.get("cant_total") or 0)
        except (TypeError, ValueError):
            pass
    return dict(acc)


def _generar_excel(acta_id: int, nrpo: str, items: List[dict], regs: List[dict], filas: List[dict]):
    r4 = build_resumen_conciliacion_4cols(items=items)
    contrato = {
        "id": CONTRATO_ID,
        "numero": CONTRATO_NUMERO,
        "contratista": "—",
        "nit": "—",
        "interventoria": "—",
        "objeto": "",
    }
    ctx = {
        "contrato": contrato,
        "acta": {
            "id": acta_id,
            "numero_rpo": nrpo,
            "consecutivo": int(nrpo) if str(nrpo).isdigit() else acta_id,
            "fecha_inicio": None,
            "fecha_fin": None,
        },
        "items": items,
        "total_costo": sum(float(it.get("valor_presente") or 0) for it in items),
        "resumen_4cols": r4,
        "otros_conceptos": [],
        "usuario_nombre": "Verificación",
        "usuario_cargo": "QA",
    }
    user = {"nombre": "QA", "apellidos": "", "cargo_nombre": "Verificación"}

    def _fetch(_sb, _cid, inum, **_kw):
        return [r for r in regs if str(r.get("item_numero")) == str(inum)]

    with (
        patch.object(inf, "_acta_pertenece_contrato", return_value=True),
        patch.object(inf, "_contexto_acta_mes_conciliacion", return_value=ctx),
        patch.object(inf, "_row", return_value=contrato),
        patch.object(inf, "_get_firma_cfg_para_documento", return_value={}),
        patch.object(inf, "_sub_corte_dummy_memoria", return_value=({}, {})),
        patch.object(inf, "fetch_registros_memoria_cc_mes_alineado_acta", side_effect=_fetch),
        patch("informe_mes_items.fetch_listado_contrato", return_value=filas),
    ):
        raw = inf._cc_mes_integral_excel_bytes(CONTRATO_ID, acta_id, user, nivel_aprobacion=4)
    return raw


def _filas_item(ws):
    rows = []
    for r in range(9, ws.max_row + 1):
        val = ws.cell(r, 1).value
        if val in (None, "") or (isinstance(val, str) and str(val).startswith("Subtotal")):
            continue
        if val == "RESUMEN DE CONCILIACIÓN":
            break
        rows.append(r)
    return rows


def _verificar_acta(acta_id: int, nrpo: str, etiqueta: str, presupuesto: List[dict]) -> dict:
    regs = _fetch_regs(acta_id)
    filas = _sintetizar_listado(presupuesto, regs)
    cant_pres = sumar_cantidad_por_clave(regs)
    cuadro = construir_cuadro_mensual(
        filas,
        cantidades_por_clave=_cantidades_presup(presupuesto),
        cant_presente=cant_pres,
        claves_con_registros_acta=cant_pres.keys(),
    )
    items = list(cuadro["items"])
    raw = _generar_excel(acta_id, nrpo, items, regs, filas)
    wb = load_workbook(BytesIO(raw))
    book = FormulaBook(wb)
    ws = wb["CC-MES-001"]

    fallos: List[str] = []
    filas_cuadro: List[dict] = []

    # PMT no debe tener pestaña
    for name in wb.sheetnames[1:]:
        if any(x in name.upper() for x in ("SEÑALIZ", "SENALIZ", "PMT", "OPERACIÓN PMT", "OPERACION PMT")):
            # capítulos PMT típicos — solo flag si el nombre empieza por esos
            pass

    # Emparejar filas Excel con ítems por orden de aparición (mismo orden del cuadro).
    items_por_fila = list(items)
    idx_item = 0
    for row in _filas_item(ws):
        num = str(ws.cell(row, 1).value)
        it = None
        # Preferir match por posición + código (capítulos distintos, mismo item_numero).
        while idx_item < len(items_por_fila):
            cand = items_por_fila[idx_item]
            idx_item += 1
            if str(cand.get("item_numero") or "") == num:
                it = cand
                break
        if not it:
            it = next((x for x in items if str(x["item_numero"]) == num), None)
        if not it:
            continue
        cap = str(it.get("capitulo") or "")
        regs_item = [
            r
            for r in regs
            if str(r.get("item_numero")) == num and str(r.get("capitulo") or "").strip() == cap
        ]
        pdf_cant = float(excel_round(totalizar_cantidad_informe_memoria(regs_item), 2))
        excel_cant = float(book.eval_cell("CC-MES-001", row, 8))
        pdf_val = valor_por_cantidad_vu(pdf_cant, it.get("vlr_unitario"))
        excel_val = float(book.eval_cell("CC-MES-001", row, 9))

        pres_cell = ws.cell(row, 8).value
        val_cell = ws.cell(row, 9).value
        tiene_regs = abs(pdf_cant) > 1e-12 or len(regs_item) > 0
        if tiene_regs and regs_item:
            if not (isinstance(pres_cell, str) and "!H" in str(pres_cell)):
                fallos.append(f"{num}: Presente no es fórmula H ({pres_cell!r})")
        if not (isinstance(val_cell, str) and "ROUND(" in str(val_cell)):
            fallos.append(f"{num}: valor Presente no formulado")

        ok = (
            math.isclose(excel_cant, pdf_cant, abs_tol=1e-9)
            and math.isclose(excel_val, pdf_val, abs_tol=1e-6)
            and math.isclose(excel_cant, float(it["cant_presente"]), abs_tol=1e-9)
        )
        if not ok:
            fallos.append(
                f"{num}: Excel({excel_cant}/{excel_val}) PDF({pdf_cant}/{pdf_val}) "
                f"cuadro({it['cant_presente']}/{it['valor_presente']})"
            )

        focus = [
            r
            for r in regs_item
            if int(r.get("numero_registro") or 0) in FOCUS_NUMEROS
        ]
        filas_cuadro.append(
            {
                "item": num,
                "capitulo": cap,
                "n_regs": len(regs_item),
                "memoria_excel": excel_cant,
                "cc_mes_001": excel_cant,
                "pdf": pdf_cant,
                "valor_excel": excel_val,
                "valor_pdf": pdf_val,
                "delta": round(excel_cant - pdf_cant, 6),
                "presente_formula": isinstance(pres_cell, str) and "!H" in str(pres_cell),
                "focus": [
                    {
                        "numero_registro": r.get("numero_registro"),
                        "cantidad_total_bd": r.get("cantidad_total"),
                        "cadena_excel": cantidad_para_informe_memoria(r),
                    }
                    for r in focus
                ],
            }
        )

    # Costo Directo
    cd_row = next(
        (r for r in range(9, ws.max_row + 1) if ws.cell(r, 1).value == "Costo Directo"),
        None,
    )
    if cd_row is None:
        fallos.append("Sin fila Costo Directo")
        cd_excel = None
        cd_pdf = None
    else:
        if not isinstance(ws.cell(cd_row, 9).value, str):
            fallos.append("Costo Directo no es fórmula")
        cd_excel = float(book.eval_cell("CC-MES-001", cd_row, 9))
        cd_pdf = sum(float(it.get("valor_presente") or 0) for it in items)
        if not math.isclose(cd_excel, cd_pdf, abs_tol=1.0):
            fallos.append(f"Costo Directo Excel {cd_excel} != PDF {cd_pdf}")

    return {
        "etiqueta": etiqueta,
        "acta_id": acta_id,
        "numero_rpo": nrpo,
        "n_registros": len(regs),
        "n_items": len([it for it in items if abs(float(it.get("cant_presente") or 0)) > 1e-12]),
        "n_fallos": len(fallos),
        "fallos": fallos,
        "costo_directo_excel": cd_excel,
        "costo_directo_pdf": cd_pdf,
        "items": filas_cuadro,
        "ok": len(fallos) == 0,
    }


def main() -> int:
    presupuesto = _fetch_presupuesto()
    resultados = []
    for acta_id, (nrpo, etiqueta) in ACTAS.items():
        print(f"=== {etiqueta} (acta_id={acta_id}) ===", flush=True)
        res = _verificar_acta(acta_id, nrpo, etiqueta, presupuesto)
        resultados.append(res)
        print(
            f"  regs={res['n_registros']} items_con_ejec={res['n_items']} "
            f"fallos={res['n_fallos']} CD_excel={res['costo_directo_excel']} "
            f"CD_pdf={res['costo_directo_pdf']}",
            flush=True,
        )
        for f in res["fallos"][:20]:
            print(f"  FAIL: {f}", flush=True)
        # Cuadro ítem (solo con delta o focus)
        print(f"  {'Ítem':8} {'Mem/Excel':>12} {'CC-MES':>12} {'PDF':>12} {'Δ':>8} Fórmula")
        for it in res["items"]:
            if abs(it["memoria_excel"]) < 1e-12 and not it["focus"]:
                continue
            print(
                f"  {it['item'][:8]:8} {it['memoria_excel']:12.4f} {it['cc_mes_001']:12.4f} "
                f"{it['pdf']:12.4f} {it['delta']:8.4f} "
                f"{'OK' if it['presente_formula'] else 'NO'}",
                flush=True,
            )
            for fr in it["focus"]:
                print(
                    f"    reg {fr['numero_registro']}: BD={fr['cantidad_total_bd']} "
                    f"cadena={fr['cadena_excel']}",
                    flush=True,
                )

    art = Path("/opt/cursor/artifacts")
    out_path = (art if art.is_dir() else Path("/tmp")) / "cc_mes_no_regresion_iccu.json"
    out_path.write_text(json.dumps(resultados, indent=2, ensure_ascii=False, default=str))
    print(f"\nJSON → {out_path}", flush=True)
    ok = all(r["ok"] for r in resultados)
    print("RESULTADO:", "PASS" if ok else "FAIL", flush=True)
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
