#!/usr/bin/env python3
"""
Dry-run: listado de so_registros del contrato ICCU-CTO-1614-2025 cuya
cantidad_total cambia con la regla Excel (HALF_UP). NO escribe en BD.

Uso:
  SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \\
    PYTHONPATH=. python3 scripts/dry_run_cantidad_regla_excel_iccu.py

  # o con AZURE_CREDENTIALS (mismo patrón que workflows QA):
  AZURE_CREDENTIALS='{...}' PYTHONPATH=. python3 scripts/dry_run_cantidad_regla_excel_iccu.py

Salida JSON en stdout + CSV opcional (--csv out.csv).
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

CONTRATO_NUMERO = "ICCU-CTO-1614-2025"


def _sb_from_env():
    url = (os.environ.get("SUPABASE_URL") or os.environ.get("VITE_SUPABASE_URL") or "").strip()
    key = (
        os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        or os.environ.get("SUPABASE_KEY")
        or ""
    ).strip()
    if url and key:
        from supabase import create_client

        return create_client(url, key)
    return None


def _sb_from_azure():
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
    app_name = "claracore-backend"
    rg = None
    for site in client.web_apps.list():
        if site.name == app_name:
            parts = site.id.split("/")
            rg = parts[parts.index("resourceGroups") + 1]
            break
    if not rg:
        raise SystemExit("claracore-backend no encontrado")
    settings = client.web_apps.list_application_settings(rg, app_name)
    props = dict(settings.properties or {})
    url = (props.get("SUPABASE_URL") or "").rstrip("/")
    key = props.get("SUPABASE_KEY") or props.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    if not (url and key):
        raise SystemExit("App Settings sin SUPABASE_URL/KEY")
    return create_client(url, key)


def _fetch_rows(sb, contrato_id: int):
    cols = (
        "id, contrato_id, numero_registro, acta_rpo_id, capitulo, item_numero, item_descripcion, "
        "unidad, longitud, ancho, espesor, cantidad, cantidad_total, vlr_unitario, costo_directo, "
        "bloqueado, es_varilla, diametro_varilla, peso_kg_m, descuento_tuberia_catalogo_id"
    )
    out = []
    off = 0
    while True:
        batch = (
            sb.table("so_registros")
            .select(cols)
            .eq("contrato_id", int(contrato_id))
            .order("id")
            .range(off, off + 999)
            .execute()
            .data
            or []
        )
        out.extend(batch)
        if len(batch) < 1000:
            break
        off += 1000
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", type=Path, default=None, help="Escribe detalle CSV")
    ap.add_argument("--incluir-sellados", action="store_true", default=False)
    args = ap.parse_args()

    sb = _sb_from_env() or _sb_from_azure()
    if sb is None:
        print(
            "MISSING_SECRETS: SUPABASE_URL+KEY o AZURE_CREDENTIALS requeridos.",
            file=sys.stderr,
        )
        return 2

    crows = (
        sb.table("contratos")
        .select("id, numero")
        .eq("numero", CONTRATO_NUMERO)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not crows:
        print(f"Contrato {CONTRATO_NUMERO} no encontrado", file=sys.stderr)
        return 1
    cid = int(crows[0]["id"])

    from sicoe_corregir_cantidad_total import plan_correccion_registros

    rows = _fetch_rows(sb, cid)
    plan = plan_correccion_registros(
        rows,
        es_sellado=lambda r: bool(r.get("bloqueado")),
        incluir_sellados=bool(args.incluir_sellados),
    )
    plan["aplicado"] = False
    plan["contrato_id"] = cid
    plan["contrato_numero"] = CONTRATO_NUMERO
    plan["registros_escaneados"] = len(rows)

    # No volcar backups en stdout
    for d in plan.get("detalle") or []:
        d.pop("backup", None)

    if args.csv:
        fields = [
            "id",
            "numero_registro",
            "acta_rpo_id",
            "capitulo",
            "item_numero",
            "cantidad_total_antes",
            "cantidad_total_despues",
            "delta_cantidad",
            "costo_directo_antes",
            "costo_directo_despues",
            "diferencia_valor",
            "sellado",
        ]
        with args.csv.open("w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
            w.writeheader()
            for d in plan.get("detalle") or []:
                w.writerow(d)
        plan["csv_path"] = str(args.csv)

    print(json.dumps(plan, ensure_ascii=False, indent=2, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
