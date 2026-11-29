#!/usr/bin/env python3
"""
Inventario de esquemas «antiguos» (C-OUT-10).

Criterio alineado con isLegacyEsquemaScene (frontend):
  - escena ausente / no-dict, o
  - scene.version ausente o < ESQUEMA_SCENE_VERSION (1)

Además reporta (sin contar como «antiguo» obligatorio) esquemas con
escena actual pero sin título / sin nombre, útiles para QA de renombre.

Fuentes: so_esquemas (paginado) + so_registros.graficos_historial (paginado).
Solo lectura. Requiere AZURE_CREDENTIALS.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

ESQUEMA_SCENE_VERSION = 1
PAGE = 1000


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


def _es_entrada_esquema(g: dict) -> bool:
    if not isinstance(g, dict):
        return False
    origen = str(g.get("origen") or "").lower()
    kind = str(g.get("kind") or "").lower()
    if origen == "esquema" or kind == "esquema":
        return True
    if g.get("esquema_id"):
        return True
    scene = g.get("scene") or g.get("esquema_scene")
    if isinstance(scene, dict) and (
        scene.get("objects")
        or scene.get("solids3d")
        or scene.get("volumeCalcs")
        or scene.get("version") is not None
    ):
        return True
    return False


def _scene_legacy(scene) -> Tuple[bool, List[str]]:
    flags: List[str] = []
    if not isinstance(scene, dict):
        flags.append("sin_escena")
        return True, flags
    ver = scene.get("version")
    try:
        ver_n = int(ver) if ver is not None else None
    except Exception:
        ver_n = None
    if ver_n is None or ver_n < ESQUEMA_SCENE_VERSION:
        flags.append("escena_sin_version")
        return True, flags
    if not str(scene.get("title") or "").strip():
        flags.append("escena_sin_titulo")
    return False, flags


def _paginate(sb, table: str, select: str, *, filters=None, order=None, max_rows=50000):
    out: List[dict] = []
    start = 0
    while start < max_rows:
        end = start + PAGE - 1
        q = sb.table(table).select(select)
        if filters:
            for fn in filters:
                q = fn(q)
        if order:
            q = q.order(order)
        q = q.range(start, end)
        batch = q.execute().data or []
        out.extend(batch)
        if len(batch) < PAGE:
            break
        start += PAGE
    return out


def scan(sb, *, contrato_id: Optional[int] = None, max_rows: int = 50000) -> dict:
    filters = []
    if contrato_id is not None:
        filters.append(lambda q, cid=contrato_id: q.eq("contrato_id", int(cid)))

    durables = []
    try:
        durables = _paginate(
            sb,
            "so_esquemas",
            "contrato_id,reporte_id,esquema_id,numero,nombre,url,scene,sin_asignar,version_actual,updated_at,created_at",
            filters=filters or None,
            order="numero",
            max_rows=max_rows,
        )
    except Exception as exc:
        print("warn so_esquemas", exc, file=sys.stderr)

    antiguos: List[dict] = []
    todos_resumen: List[dict] = []
    seen = set()
    stats = {
        "so_esquemas_rows": len(durables),
        "con_escena": 0,
        "sin_escena": 0,
        "version_ok": 0,
        "version_legacy": 0,
        "sin_titulo": 0,
        "sin_nombre": 0,
    }

    def _add(item: dict, *, is_antiguo: bool):
        key = (item.get("contrato_id"), item.get("esquema_id") or item.get("numero"), item.get("fuente"))
        if key in seen:
            return
        seen.add(key)
        todos_resumen.append({
            "contrato_id": item.get("contrato_id"),
            "reporte_id": item.get("reporte_id"),
            "esquema_id": item.get("esquema_id"),
            "numero": item.get("numero"),
            "nombre": item.get("nombre"),
            "flags": item.get("flags") or [],
            "fuente": item.get("fuente"),
            "legacy": is_antiguo,
        })
        if is_antiguo:
            antiguos.append(item)

    for row in durables:
        scene = _parse_jsonish(row.get("scene"))
        legacy, flags = _scene_legacy(scene)
        if isinstance(scene, dict):
            stats["con_escena"] += 1
        else:
            stats["sin_escena"] += 1
        if legacy and "escena_sin_version" in flags:
            stats["version_legacy"] += 1
        elif isinstance(scene, dict):
            stats["version_ok"] += 1
        if "escena_sin_titulo" in flags:
            stats["sin_titulo"] += 1
        if not str(row.get("nombre") or "").strip():
            stats["sin_nombre"] += 1
            flags = list(flags) + (["sin_nombre"] if "sin_nombre" not in flags else [])
        item = {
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
            "version_actual": row.get("version_actual"),
            "fuente": "so_esquemas",
        }
        # Antiguo = escena legacy (sin versión) o solo-PNG (sin escena).
        _add(item, is_antiguo=legacy)

    # Historial embebido: esquemas no aún en so_esquemas o con escena vieja allí.
    reg_filters = []
    if contrato_id is not None:
        reg_filters.append(lambda q, cid=contrato_id: q.eq("contrato_id", int(cid)))
    reg_filters.append(lambda q: q.not_.is_("graficos_historial", "null"))
    regs = _paginate(
        sb,
        "so_registros",
        "id,contrato_id,reporte_id,numero_registro,grafico_numero,grafico_descripcion,graficos_historial",
        filters=reg_filters,
        order="id",
        max_rows=max_rows,
    )

    hist_esquemas = 0
    for reg in regs:
        hist = _parse_jsonish(reg.get("graficos_historial")) or []
        if not isinstance(hist, list):
            continue
        for g in hist:
            if not _es_entrada_esquema(g):
                continue
            hist_esquemas += 1
            scene = _parse_jsonish(g.get("scene") or g.get("esquema_scene"))
            legacy, flags = _scene_legacy(scene)
            if not str(g.get("nombre") or g.get("descripcion") or "").strip():
                flags = list(flags) + (["sin_nombre"] if "sin_nombre" not in flags else [])
            eid = g.get("esquema_id") or (f"num:{g.get('numero')}" if g.get("numero") is not None else None)
            # Dedup vs so_esquemas: misma clave contrato+esquema_id
            key_durable = (reg.get("contrato_id"), eid, "so_esquemas")
            if key_durable in seen and not legacy:
                continue
            item = {
                "contrato_id": reg.get("contrato_id"),
                "reporte_id": reg.get("reporte_id"),
                "registro_id": reg.get("id"),
                "numero_registro": reg.get("numero_registro"),
                "esquema_id": eid,
                "numero": g.get("numero"),
                "nombre": g.get("nombre") or g.get("descripcion") or reg.get("grafico_descripcion"),
                "url": g.get("url"),
                "flags": flags,
                "has_scene": isinstance(scene, dict),
                "fuente": "graficos_historial",
            }
            _add(item, is_antiguo=legacy)

    stats["hist_esquema_entradas"] = hist_esquemas
    stats["registros_con_historial"] = len(regs)

    # Destacar números pedidos
    highlight_nums = {164, 235}
    highlights = [a for a in antiguos + todos_resumen if a.get("numero") in highlight_nums]

    # Nombres que parecen archivo temporal (síntoma del bug de no guardar título).
    nombre_archivo = [
        t for t in todos_resumen
        if isinstance(t.get("nombre"), str)
        and (
            t["nombre"].lower().endswith(".png")
            or t["nombre"].lower().startswith("esquema_")
            or t["nombre"].lower().startswith("esquema-")
        )
    ]

    return {
        "ok": True,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "esquema_scene_version_actual": ESQUEMA_SCENE_VERSION,
        "stats": {
            **stats,
            "nombre_tipo_archivo_count": len(nombre_archivo),
        },
        "antiguos_count": len(antiguos),
        "antiguos": antiguos,
        "todos_count": len(todos_resumen),
        "todos": todos_resumen,
        "nombre_tipo_archivo": nombre_archivo,
        "highlights": highlights,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--contrato-id", type=int, default=None)
    ap.add_argument("--max-rows", type=int, default=50000)
    ap.add_argument("--out", default="/tmp/esquemas_antiguos.json")
    args = ap.parse_args()
    if not os.environ.get("AZURE_CREDENTIALS"):
        print("AZURE_CREDENTIALS ausente", file=sys.stderr)
        return 2
    sb = _azure_supabase()
    report = scan(sb, contrato_id=args.contrato_id, max_rows=args.max_rows)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print("so_esquemas", report["stats"].get("so_esquemas_rows"),
          "antiguos", report["antiguos_count"],
          "todos", report["todos_count"],
          "→", args.out)
    print("stats", json.dumps(report["stats"], ensure_ascii=False))
    hits = [a for a in report["antiguos"] if a.get("numero") == 164]
    hits += [h for h in report.get("highlights") or [] if h.get("numero") == 164]
    # dedup print
    seen = set()
    for h in hits:
        k = (h.get("esquema_id"), h.get("fuente"), h.get("registro_id"))
        if k in seen:
            continue
        seen.add(k)
        print("hit #164", json.dumps(h, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
