#!/usr/bin/env python3
"""Aplica Ancho = kg/m en registros es_varilla (con respaldo). Requiere confirmación.

Uso:
  PYTHONPATH=backend python3 backend/scripts/aplicar_varilla_ancho_kg_m.py --yes
  PYTHONPATH=backend python3 backend/scripts/aplicar_varilla_ancho_kg_m.py --contrato-id 3 --yes
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))


def _prime_env() -> None:
    url = os.environ.get("SUPABASE_URL") or os.environ.get("VITE_SUPABASE_URL") or ""
    key = (
        os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        or os.environ.get("SUPABASE_KEY")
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

from supabase import create_client  # noqa: E402
from sicoe_varilla_ancho_backfill import plan_backfill_ancho_varilla  # noqa: E402


def _paginar(sb, contrato_id: int | None):
    rows = []
    offset = 0
    while True:
        q = (
            sb.table("so_registros")
            .select(
                "id,numero_registro,contrato_id,capitulo,item_numero,unidad,"
                "longitud,ancho,espesor,cantidad,cantidad_total,peso_kg_m,"
                "diametro_varilla,es_varilla"
            )
            .eq("es_varilla", True)
            .order("id")
            .range(offset, offset + 999)
        )
        if contrato_id is not None:
            q = q.eq("contrato_id", contrato_id)
        batch = q.execute().data or []
        rows.extend(batch)
        if len(batch) < 1000:
            break
        offset += 1000
    return rows


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--contrato-id", type=int, default=None)
    ap.add_argument("--yes", action="store_true", help="Ejecutar UPDATE (sin esto solo dry-run)")
    args = ap.parse_args()
    sb = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])
    regs = _paginar(sb, args.contrato_id)
    plan = plan_backfill_ancho_varilla(regs)
    print(
        f"varilla={plan['total_varilla']} a_aplicar={plan['a_aplicar']} "
        f"bloqueados={plan['bloqueados_cambian_total']}",
        flush=True,
    )
    if plan["bloqueados_cambian_total"]:
        print("ABORT: hay filas cuyo total cambiaría.", flush=True)
        return 2
    if not args.yes:
        print("Dry-run. Pase --yes para aplicar.", flush=True)
        return 0
    ok = 0
    err = 0
    for u in plan["updates"]:
        rid = u["id"]
        patch = {
            "ancho": u["ancho"],
            "peso_kg_m": u["peso_kg_m"],
            "ancho_backup_varilla_kg": u["ancho_backup_varilla_kg"],
        }
        try:
            res = sb.table("so_registros").update(patch).eq("id", rid).execute()
            data = res.data or []
            if not data:
                res = (
                    sb.table("so_registros")
                    .update({"ancho": u["ancho"], "peso_kg_m": u["peso_kg_m"]})
                    .eq("id", rid)
                    .execute()
                )
                data = res.data or []
            if data:
                ok += 1
            else:
                print(f"FAIL id={rid}: update vacío (RLS / falta service role)", flush=True)
                err += 1
        except Exception as e:
            print(f"FAIL id={rid}: {e}", flush=True)
            err += 1
    print(json.dumps({"updated": ok, "errors": err}), flush=True)
    if err and ok == 0:
        print(
            "Hint: use SUPABASE_SERVICE_ROLE_KEY o POST /sicoe-obra/{id}/varilla-ancho-kg-m?dry_run=false",
            flush=True,
        )
    return 0 if err == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
