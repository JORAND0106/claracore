#!/usr/bin/env python3
"""
Recalcula cantidad_total y costo_directo de TODOS los so_registros (incl. sellados)
con la regla única de plataforma.

Uso (desde backend/ con SUPABASE_* en el entorno):
  python scripts/sicoe_recalcular_cant_total_fuente_unica.py
  python scripts/sicoe_recalcular_cant_total_fuente_unica.py --apply
  python scripts/sicoe_recalcular_cant_total_fuente_unica.py --contrato-id 12 --apply

Antes de --apply escribe JSON de respaldo en /tmp (o --backup-dir).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))


def _load_env():
    for candidate in (ROOT / ".env", ROOT.parent / ".env"):
        if not candidate.exists():
            continue
        for line in candidate.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if not s or s.startswith("#") or "=" not in s:
                continue
            k, v = s.split("=", 1)
            k, v = k.strip(), v.strip().strip('"').strip("'")
            os.environ.setdefault(k, v)


def _client():
    from supabase import create_client

    url = os.environ.get("SUPABASE_URL") or os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
    key = (
        os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        or os.environ.get("SUPABASE_KEY")
        or os.environ.get("SUPABASE_ANON_KEY")
    )
    if not url or not key:
        raise SystemExit("Faltan SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY (o SUPABASE_KEY).")
    return create_client(url, key)


def _fetch_rows(sb, contrato_id=None):
    cols = (
        "id, contrato_id, numero_registro, unidad, longitud, ancho, espesor, cantidad, "
        "cantidad_total, vlr_unitario, costo_directo, bloqueado, es_varilla, "
        "diametro_varilla, peso_kg_m, descuento_tuberia_catalogo_id, "
        "n1_estado, n2_estado, n3_estado, n4_estado, n5_estado, n6_estado"
    )
    out = []
    off = 0
    while True:
        q = sb.table("so_registros").select(cols).order("id")
        if contrato_id is not None:
            q = q.eq("contrato_id", int(contrato_id))
        batch = q.range(off, off + 999).execute().data or []
        out.extend(batch)
        if len(batch) < 1000:
            break
        off += 1000
    return out


def _es_sellado(row: dict) -> bool:
    if row.get("bloqueado") is True:
        return True
    for k in ("n6_estado", "n5_estado", "n4_estado", "n3_estado", "n2_estado", "n1_estado"):
        st = str(row.get(k) or "").strip().lower()
        if st in ("aprobado", "approved"):
            # Heurística CLI: si algún nivel está aprobado y bloqueado no vino, tratar como sellado
            # si bloqueado es True ya retornamos arriba. Aquí marcamos si hay Aprobado en el máx
            # conocido de la fila (último no vacío).
            pass
    # Sin mapa de nivel máximo del contrato en CLI: usar bloqueado como fuente principal.
    return False


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Escribe en BD (default: dry-run)")
    parser.add_argument("--contrato-id", type=int, default=None)
    parser.add_argument("--backup-dir", type=str, default="/tmp")
    parser.add_argument("--informe", type=str, default=None, help="Ruta JSON del informe")
    args = parser.parse_args()

    _load_env()
    from sicoe_corregir_cantidad_total import (
        escribir_respaldo_correccion,
        payload_update_derivados,
        plan_correccion_registros,
    )

    sb = _client()
    rows = _fetch_rows(sb, args.contrato_id)
    plan = plan_correccion_registros(rows, es_sellado=_es_sellado, incluir_sellados=True)

    informe = {
        "dry_run": not args.apply,
        "contrato_id": args.contrato_id,
        "registros_revisados": len(rows),
        "corregidos": plan["corregidos"],
        "sellados_corregidos": plan["sellados_corregidos"],
        "delta_cantidad_total": plan["delta_cantidad_total"],
        "delta_costo_directo_total": plan["delta_costo_directo_total"],
        "revisables_count": plan["revisables_count"],
        "por_contrato": plan["por_contrato"],
        "revisables": plan["revisables"],
    }

    print(
        f"Revisados={len(rows)} corregibles={plan['corregidos']} "
        f"sellados={plan['sellados_corregidos']} "
        f"Δcant={plan['delta_cantidad_total']} Δcosto={plan['delta_costo_directo_total']} "
        f"revisables(>|0.5|)={plan['revisables_count']}"
    )
    for pc in plan["por_contrato"]:
        print(
            f"  contrato {pc['contrato_id']}: {pc['corregidos']} filas "
            f"(sellados {pc['sellados_corregidos']}) "
            f"Δcant={pc['delta_cantidad_total']} Δcosto={pc['delta_costo_directo_total']} "
            f"revisables={pc['revisables']}"
        )
    if plan["revisables"]:
        print("Registros a revisar (|Δ cantidad| > 0,5):")
        for r in plan["revisables"][:50]:
            print(
                f"  c={r['contrato_id']} nro={r['numero_registro']} id={r['id']} "
                f"{r['cantidad_total_antes']} → {r['cantidad_total_despues']} "
                f"(Δ {r['delta_cantidad']})"
            )
        if len(plan["revisables"]) > 50:
            print(f"  … y {len(plan['revisables']) - 50} más")

    if args.informe:
        Path(args.informe).write_text(
            json.dumps(informe, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        print(f"Informe: {args.informe}")

    if not args.apply:
        print("Dry-run: no se modificó nada. Reejecute con --apply para aplicar.")
        return 0

    if plan["corregidos"] == 0:
        print("Nada que aplicar.")
        return 0

    backup = escribir_respaldo_correccion(
        plan,
        destino=Path(args.backup_dir)
        / f"backup_sicoe_cant_total_fuente_unica_{plan['corregidos']}.json",
        meta={"cli": True, "contrato_id": args.contrato_id, "apply": True},
    )
    print(f"Respaldo: {backup}")

    aplicados = 0
    for d in plan["detalle"]:
        upd = payload_update_derivados(d)
        sb.table("so_registros").update(upd).eq("id", d["id"]).eq(
            "contrato_id", d["contrato_id"]
        ).execute()
        aplicados += 1
    print(f"Aplicados: {aplicados}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
