#!/usr/bin/env python3
"""Dry-run: listado de registros es_varilla a los que se asignaría Ancho = kg/m.

NO aplica cambios. Entrega CSV/JSON con Long, Cantidad, peso asignado,
cantidad_total actual y resultante (debe coincidir).

Uso:
  PYTHONPATH=backend python3 backend/scripts/dry_run_varilla_ancho_kg_m.py
  PYTHONPATH=backend python3 backend/scripts/dry_run_varilla_ancho_kg_m.py --contrato-id 3
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))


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
    args = ap.parse_args()
    sb = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])
    regs = _paginar(sb, args.contrato_id)
    plan = plan_backfill_ancho_varilla(regs)

    art = Path("/opt/cursor/artifacts")
    out_dir = art if art.is_dir() else Path("/tmp")
    json_path = out_dir / "dry_run_varilla_ancho_kg_m.json"
    csv_path = out_dir / "dry_run_varilla_ancho_kg_m.csv"
    json_path.write_text(json.dumps(plan, indent=2, ensure_ascii=False, default=str))

    cols = [
        "numero_registro",
        "contrato_id",
        "item_numero",
        "diametro_varilla",
        "longitud",
        "cantidad",
        "ancho_actual",
        "peso_kg_m_bd",
        "peso_asignado_ancho",
        "cantidad_total_actual",
        "cantidad_total_resultante",
        "mismo_total",
        "necesita_update",
        "bloqueado_cambia_total",
    ]
    with csv_path.open("w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=cols, extrasaction="ignore")
        w.writeheader()
        for f in plan["filas"]:
            w.writerow(f)

    print(
        f"varilla={plan['total_varilla']} a_aplicar={plan['a_aplicar']} "
        f"ya_ok={plan['ya_ok']} bloqueados={plan['bloqueados_cambian_total']}",
        flush=True,
    )
    # Foco 606-613
    foco = [
        f
        for f in plan["filas"]
        if f.get("numero_registro") in set(range(606, 614))
    ]
    if foco:
        print("\nFoco #606–#613:", flush=True)
        print(
            f"{'#':>4} {'Long':>8} {'Cant':>6} {'Peso→Ancho':>10} "
            f"{'Tot act':>10} {'Tot res':>10} {'Δ':>6} OK",
            flush=True,
        )
        for f in sorted(foco, key=lambda x: int(x.get("numero_registro") or 0)):
            d = (f.get("cantidad_total_resultante") or 0) - (f.get("cantidad_total_actual") or 0)
            print(
                f"{f['numero_registro']:>4} {f['longitud']!s:>8} {f['cantidad']!s:>6} "
                f"{f['peso_asignado_ancho']!s:>10} {f['cantidad_total_actual']!s:>10} "
                f"{f['cantidad_total_resultante']!s:>10} {d:6.4f} "
                f"{'OK' if f['mismo_total'] else 'FAIL'}",
                flush=True,
            )
    print(f"\nJSON → {json_path}", flush=True)
    print(f"CSV  → {csv_path}", flush=True)
    if plan["bloqueados_cambian_total"]:
        print("ADVERTENCIA: hay filas cuyo total cambiaría — no aplicarlas.", flush=True)
        return 2
    print("DRY-RUN OK — ningún total cambia en a_aplicar. Esperando confirmación.", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
