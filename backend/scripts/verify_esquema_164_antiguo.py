#!/usr/bin/env python3
"""
Verificación de evidencia para el caso #164 / reporte (C-OUT-10).
Solo lectura: scene, nombre, versiones, asignaciones.
"""
from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timezone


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


def _parse(raw):
    if isinstance(raw, (dict, list)):
        return raw
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except Exception:
            return None
    return None


def main() -> int:
    if not os.environ.get("AZURE_CREDENTIALS"):
        print("AZURE_CREDENTIALS ausente", file=sys.stderr)
        return 2
    sb = _azure_supabase()
    out = {
        "ok": True,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "numero": 164,
    }

    durable = (
        sb.table("so_esquemas")
        .select("contrato_id,reporte_id,esquema_id,numero,nombre,url,scene,version_actual,sin_asignar,updated_at")
        .eq("numero", 164)
        .limit(5)
        .execute()
        .data
        or []
    )
    out["so_esquemas"] = []
    for row in durable:
        scene = _parse(row.get("scene"))
        out["so_esquemas"].append({
            "contrato_id": row.get("contrato_id"),
            "reporte_id": row.get("reporte_id"),
            "esquema_id": row.get("esquema_id"),
            "nombre": row.get("nombre"),
            "version_actual": row.get("version_actual"),
            "has_scene": isinstance(scene, dict),
            "scene_version": scene.get("version") if isinstance(scene, dict) else None,
            "scene_title": scene.get("title") if isinstance(scene, dict) else None,
            "n_objects": len(scene.get("objects") or []) if isinstance(scene, dict) else 0,
            "n_solids": len(scene.get("solids3d") or []) if isinstance(scene, dict) else 0,
            "n_calcs": len(scene.get("volumeCalcs") or []) if isinstance(scene, dict) else 0,
            "url": row.get("url"),
            "updated_at": row.get("updated_at"),
        })

    # Historial en registros
    regs = (
        sb.table("so_registros")
        .select("id,contrato_id,reporte_id,numero_registro,grafico_numero,grafico_descripcion,graficos_historial")
        .not_.is_("graficos_historial", "null")
        .limit(5000)
        .execute()
        .data
        or []
    )
    hits = []
    for reg in regs:
        hist = _parse(reg.get("graficos_historial")) or []
        if not isinstance(hist, list):
            continue
        for g in hist:
            if not isinstance(g, dict):
                continue
            if g.get("numero") != 164 and str(g.get("esquema_id") or "") != "num:164":
                continue
            scene = _parse(g.get("scene") or g.get("esquema_scene"))
            hits.append({
                "registro_id": reg.get("id"),
                "reporte_id": reg.get("reporte_id"),
                "numero_registro": reg.get("numero_registro"),
                "nombre": g.get("nombre") or g.get("descripcion") or reg.get("grafico_descripcion"),
                "has_scene": isinstance(scene, dict),
                "scene_version": scene.get("version") if isinstance(scene, dict) else None,
                "scene_title": scene.get("title") if isinstance(scene, dict) else None,
                "url": g.get("url"),
            })
    out["historial_hits"] = hits

    # Versiones
    vers = []
    try:
        for row in durable:
            eid = row.get("esquema_id")
            if not eid:
                continue
            vrows = (
                sb.table("so_esquema_versiones")
                .select("esquema_id,version,nombre,created_at")
                .eq("esquema_id", eid)
                .order("version", desc=True)
                .limit(20)
                .execute()
                .data
                or []
            )
            vers.extend(vrows)
    except Exception as exc:
        out["versiones_error"] = str(exc)
    out["versiones"] = vers

    # Reporte numero (si existe)
    if durable:
        rid = durable[0].get("reporte_id")
        try:
            rep = (
                sb.table("so_reportes")
                .select("id,numero_reporte,contrato_id")
                .eq("id", rid)
                .limit(1)
                .execute()
                .data
                or []
            )
            out["reporte"] = rep[0] if rep else {"id": rid}
        except Exception as exc:
            out["reporte_error"] = str(exc)

    path = os.environ.get("OUT", "/tmp/verify_esquema_164.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
    print(json.dumps(out, ensure_ascii=False, indent=2)[:4000])
    print("→", path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
