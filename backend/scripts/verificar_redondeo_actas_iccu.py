#!/usr/bin/env python3
"""
Cuadro de verificación BD / ClaraCore / PDF / Excel para Acta RPO 1 y 2
del contrato ICCU-CTO-1614-2025 (incluye regs 483, 484, 732, 733).

Requiere SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (o AZURE_CREDENTIALS).
No escribe en BD.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

CONTRATO = "ICCU-CTO-1614-2025"
REGS_FOCO = {483, 484, 732, 733}


def _sb():
    url = (os.environ.get("SUPABASE_URL") or "").strip()
    key = (
        os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_KEY") or ""
    ).strip()
    if url and key:
        from supabase import create_client

        return create_client(url, key)
    raw = os.environ.get("AZURE_CREDENTIALS")
    if not raw:
        return None
    import json as _json

    from azure.identity import ClientSecretCredential
    from azure.mgmt.web import WebSiteManagementClient
    from supabase import create_client

    creds = _json.loads(raw)
    credential = ClientSecretCredential(
        creds["tenantId"], creds["clientId"], creds["clientSecret"]
    )
    client = WebSiteManagementClient(credential, creds["subscriptionId"])
    rg = None
    for site in client.web_apps.list():
        if site.name == "claracore-backend":
            parts = site.id.split("/")
            rg = parts[parts.index("resourceGroups") + 1]
            break
    if not rg:
        raise SystemExit("claracore-backend no encontrado")
    props = dict(client.web_apps.list_application_settings(rg, "claracore-backend").properties or {})
    url = (props.get("SUPABASE_URL") or "").rstrip("/")
    key = props.get("SUPABASE_KEY") or props.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    return create_client(url, key)


def main() -> int:
    from informes_formatos_numericos import fmt_cant_informe
    from plataforma_redondeo import excel_round, redondear_costo_directo
    from sicoe_cantidad_redondeo import (
        cantidad_para_informe_memoria,
        cantidad_total_como_excel,
    )

    sb = _sb()
    if sb is None:
        print("MISSING_SECRETS", file=sys.stderr)
        return 2

    c = (
        sb.table("contratos").select("id").eq("numero", CONTRATO).limit(1).execute().data or []
    )
    if not c:
        print("contrato no encontrado", file=sys.stderr)
        return 1
    cid = int(c[0]["id"])
    actas = (
        sb.table("actas")
        .select("id, numero_rpo, consecutivo")
        .eq("contrato_id", cid)
        .eq("tipo_grupo", "RPO")
        .in_("consecutivo", [1, 2])
        .execute()
        .data
        or []
    )
    by_cons = {int(a["consecutivo"]): a for a in actas}

    out = {"contrato": CONTRATO, "contrato_id": cid, "actas": {}}
    for cons in (1, 2):
        a = by_cons.get(cons)
        if not a:
            out["actas"][str(cons)] = {"error": "acta no encontrada"}
            continue
        aid = int(a["id"])
        regs = []
        off = 0
        while True:
            batch = (
                sb.table("so_registros")
                .select(
                    "id, numero_registro, capitulo, item_numero, item_descripcion, unidad, "
                    "longitud, ancho, espesor, cantidad, cantidad_total, vlr_unitario, costo_directo, "
                    "peso_kg_m, es_varilla, descuento_tuberia_catalogo_id, acta_rpo_id"
                )
                .eq("contrato_id", cid)
                .eq("acta_rpo_id", aid)
                .order("id")
                .range(off, off + 999)
                .execute()
                .data
                or []
            )
            regs.extend(batch)
            if len(batch) < 1000:
                break
            off += 1000

        filas = []
        diffs = 0
        for r in regs:
            bd = float(r.get("cantidad_total") or 0)
            excel_prod = float(cantidad_total_como_excel(r))
            clara = float(cantidad_para_informe_memoria(r))  # guardado
            pdf_txt = fmt_cant_informe(clara, unidad=r.get("unidad"))
            # Excel memoria: ROUND(producto) — mismo que excel_prod
            excel_val = excel_prod
            pdf_num = float(pdf_txt.replace(",", "")) if pdf_txt not in ("—",) else None
            ok = (
                abs(bd - clara) < 1e-9
                and abs(bd - excel_val) < 1e-9
                and pdf_num is not None
                and abs(pdf_num - excel_val) < 1e-9
            )
            if not ok:
                diffs += 1
            filas.append(
                {
                    "id": r.get("id"),
                    "numero_registro": r.get("numero_registro"),
                    "item_numero": r.get("item_numero"),
                    "capitulo": r.get("capitulo"),
                    "bd": bd,
                    "claracore": clara,
                    "pdf": pdf_txt,
                    "excel_prod": excel_val,
                    "ok": ok,
                    "foco": int(r.get("numero_registro") or 0) in REGS_FOCO
                    or int(r.get("id") or 0) in REGS_FOCO,
                }
            )

        # Totales por ítem
        por_item = {}
        for f in filas:
            k = (str(f.get("capitulo") or ""), str(f.get("item_numero") or ""))
            slot = por_item.setdefault(
                k, {"capitulo": k[0], "item_numero": k[1], "bd": 0.0, "excel": 0.0, "n": 0}
            )
            slot["bd"] += f["bd"]
            slot["excel"] += f["excel_prod"]
            slot["n"] += 1
        items = []
        for slot in sorted(por_item.values(), key=lambda x: (x["capitulo"], x["item_numero"])):
            slot["bd"] = excel_round(slot["bd"], 2)
            slot["excel"] = excel_round(slot["excel"], 2)
            slot["ok"] = abs(slot["bd"] - slot["excel"]) < 1e-9
            items.append(slot)

        out["actas"][str(cons)] = {
            "acta_id": aid,
            "numero_rpo": a.get("numero_rpo"),
            "registros": len(filas),
            "diferencias": diffs,
            "total_bd": excel_round(sum(f["bd"] for f in filas), 2),
            "total_excel": excel_round(sum(f["excel_prod"] for f in filas), 2),
            "foco": [f for f in filas if f["foco"]],
            "por_item": items,
            "detalle": filas,
        }

    print(json.dumps(out, ensure_ascii=False, indent=2, default=str))
    return 0 if all(
        (out["actas"].get(str(c)) or {}).get("diferencias", 1) == 0 for c in (1, 2)
    ) else 1


if __name__ == "__main__":
    raise SystemExit(main())
