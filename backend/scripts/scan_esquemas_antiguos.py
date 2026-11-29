#!/usr/bin/env python3
"""
Inventario de esquemas SicoeObra «antiguos» (sin version de escena actual,
sin título, o sin origen/kind) para verificación C-OUT-10.

Uso (con AZURE_CREDENTIALS en el entorno, como los scripts de regen):
  PYTHONPATH=. python3 scripts/scan_esquemas_antiguos.py --out /tmp/esquemas_antiguos.json

No modifica datos.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional


def _azure_supabase():
    from azure.identity import ClientSecretCredential
    from azure.mgmt.web import WebSiteManagementClient
    from supabase import create_client

    creds = json.loads(os.environ["AZURE_CREDENTIALS"])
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
    props = dict(client.web_apps.list_application_settings(rg, app_name).properties or {})
    url = (props.get("SUPABASE_URL") or "").rstrip("/")
    key = props.get("SUPABASE_KEY") or props.get("SUPABASE_SERVICE_ROLE_KEY") or ""
    if not (url and key):
        raise SystemExit("App Settings sin SUPABASE_URL/KEY")
    return create_client(url, key)


def _parse_jsonish(raw):
    if raw is None:
        return None
    if isinstance(raw, (dict, list)):
        return raw
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except Exception:
            return None
    return None


def _scene_is_legacy(scene: Optional[dict]) -> bool:
    if not isinstance(scene, dict):
        return True
    ver = scene.get("version")
    try:
        if ver is None or int(ver) < 1:
            return True
    except Exception:
        return True
    return False


def _flags_for_entrada(g: dict) -> List[str]:
    flags = []
    origen = str(g.get("origen") or "").lower()
    kind = str(g.get("kind") or "").lower()
    scene = g.get("scene") or g.get("esquema_scene")
    if not isinstance(scene, dict):
        flags.append("sin_escena")
    elif _scene_is_legacy(scene):
        flags.append("escena_sin_version")
    if not str(g.get("nombre") or g.get("descripcion") or "").strip():
        flags.append("sin_nombre")
    if origen not in ("esquema",) and kind not in ("esquema",) and not g.get("esquema_id"):
        flags.append("sin_origen_kind_id")
    if isinstance(scene, dict) and not str(scene.get("title") or "").strip():
        flags.append("escena_sin_titulo")
    return flags


def scan(sb, *, contrato_id: Optional[int] = None, limit_regs: int = 5000) -> dict:
    q = sb.table("so_registros").select(
        "id,contrato_id,reporte_id,numero_registro,grafico_numero,grafico_descripcion,graficos_historial"
    )
    if contrato_id is not None:
        q = q.eq("contrato_id", int(contrato_id))
    q = q.limit(int(limit_regs))
    rows = q.execute().data or []

    antiguos: List[dict] = []
    seen = set()
    for reg in rows:
        hist = _parse_jsonish(reg.get("graficos_historial")) or []
        if not isinstance(hist, list):
            continue
        for g in hist:
            if not isinstance(g, dict):
                continue
            flags = _flags_for_entrada(g)
            if not flags:
                continue
            eid = g.get("esquema_id") or (f"num:{g.get('numero')}" if g.get("numero") is not None else None)
            key = (reg.get("contrato_id"), eid or g.get("url"))
            if key in seen:
                continue
            seen.add(key)
            antiguos.append({
                "contrato_id": reg.get("contrato_id"),
                "reporte_id": reg.get("reporte_id"),
                "registro_id": reg.get("id"),
                "numero_registro": reg.get("numero_registro"),
                "esquema_id": eid,
                "numero": g.get("numero"),
                "nombre": g.get("nombre") or g.get("descripcion") or reg.get("grafico_descripcion"),
                "url": g.get("url"),
                "flags": flags,
                "has_scene": isinstance(g.get("scene") or g.get("esquema_scene"), dict),
            })

    # También so_esquemas durables
    try:
        dq = sb.table("so_esquemas").select(
            "contrato_id,reporte_id,esquema_id,numero,nombre,url,scene,sin_asignar,version_actual"
        )
        if contrato_id is not None:
            dq = dq.eq("contrato_id", int(contrato_id))
        durables = dq.limit(5000).execute().data or []
    except Exception as exc:
        durables = []
        print("warn so_esquemas", exc, file=sys.stderr)

    for row in durables:
        scene = row.get("scene")
        g = {
            "origen": "esquema",
            "kind": "esquema",
            "esquema_id": row.get("esquema_id"),
            "numero": row.get("numero"),
            "nombre": row.get("nombre"),
            "url": row.get("url"),
            "scene": scene,
        }
        flags = _flags_for_entrada(g)
        if not flags and _scene_is_legacy(scene if isinstance(scene, dict) else None):
            flags = ["escena_sin_version"]
        if not flags:
            continue
        key = (row.get("contrato_id"), row.get("esquema_id"))
        if key in seen:
            continue
        seen.add(key)
        antiguos.append({
            "contrato_id": row.get("contrato_id"),
            "reporte_id": row.get("reporte_id"),
            "registro_id": None,
            "esquema_id": row.get("esquema_id"),
            "numero": row.get("numero"),
            "nombre": row.get("nombre"),
            "url": row.get("url"),
            "flags": flags,
            "has_scene": isinstance(scene, dict),
            "sin_asignar": row.get("sin_asignar"),
            "fuente": "so_esquemas",
        })

    return {
        "ok": True,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "registros_scanned": len(rows),
        "antiguos_count": len(antiguos),
        "antiguos": antiguos,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--contrato-id", type=int, default=None)
    ap.add_argument("--limit-regs", type=int, default=8000)
    ap.add_argument("--out", default="/tmp/esquemas_antiguos.json")
    args = ap.parse_args()
    if not os.environ.get("AZURE_CREDENTIALS"):
        print("AZURE_CREDENTIALS ausente", file=sys.stderr)
        return 2
    sb = _azure_supabase()
    report = scan(sb, contrato_id=args.contrato_id, limit_regs=args.limit_regs)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print("antiguos", report["antiguos_count"], "→", args.out)
    # Destacar #164 si aparece
    hits = [a for a in report["antiguos"] if a.get("numero") == 164]
    if hits:
        print("hit #164", json.dumps(hits, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
