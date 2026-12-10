#!/usr/bin/env python3
"""
Inventario datos vs lo que listaría la UI (esEntradaEsquema + durables).
Reportes por defecto: 54, 57, 100, 115. Solo lectura.
"""
from __future__ import annotations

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


def _parse(raw):
    if isinstance(raw, (dict, list)):
        return raw
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except Exception:
            return None
    return None


def es_entrada_esquema(g: dict) -> bool:
    if not isinstance(g, dict) or not g.get("url"):
        return False
    origen = str(g.get("origen") or "").lower()
    kind = str(g.get("kind") or "").lower()
    if kind in ("esquema-pdf", "esquema-dxf", "esquema-scene", "memoria-calculo", "grafico-isometrico"):
        return False
    if origen == "esquema" or kind == "esquema":
        return True
    if g.get("esquema_id"):
        return True
    scene = g.get("scene") or g.get("esquema_scene")
    if isinstance(scene, dict) and (
        scene.get("objects") or scene.get("solids3d") or scene.get("volumeCalcs")
    ):
        return True
    return False


def key_esquema(g: dict) -> str:
    if g.get("esquema_id"):
        return str(g["esquema_id"])
    if g.get("numero") is not None and g.get("numero") != "":
        return f"num:{g['numero']}"
    return f"url:{g.get('url')}"


def scene_stats(scene) -> dict:
    if not isinstance(scene, dict):
        return {"has": False, "empty": True, "objects": 0, "solids": 0, "calcs": 0}
    o = len(scene.get("objects") or [])
    s = len(scene.get("solids3d") or [])
    c = len(scene.get("volumeCalcs") or [])
    return {"has": True, "empty": o + s + c == 0, "objects": o, "solids": s, "calcs": c, "title": scene.get("title")}


def inventariar_reporte(sb, numero_reporte: int) -> dict:
    reps = (
        sb.table("so_reportes")
        .select("id,numero_reporte,contrato_id")
        .eq("numero_reporte", int(numero_reporte))
        .limit(5)
        .execute()
        .data
        or []
    )
    out = {
        "numero_reporte": numero_reporte,
        "reportes": [],
    }
    for rep in reps:
        rid = rep["id"]
        cid = rep["contrato_id"]
        regs = (
            sb.table("so_registros")
            .select("id,numero_registro,grafico_url,grafico_numero,grafico_descripcion,graficos_historial")
            .eq("reporte_id", rid)
            .eq("contrato_id", cid)
            .limit(2000)
            .execute()
            .data
            or []
        )
        ui_map: Dict[str, dict] = {}
        hist_entries = 0
        hist_esquema = 0
        hist_sin_url = 0
        for reg in regs:
            hist = _parse(reg.get("graficos_historial")) or []
            if not isinstance(hist, list):
                continue
            for g in hist:
                if not isinstance(g, dict):
                    continue
                hist_entries += 1
                if not g.get("url") and (g.get("esquema_id") or g.get("scene") or g.get("origen") == "esquema"):
                    hist_sin_url += 1
                if not es_entrada_esquema(g):
                    continue
                hist_esquema += 1
                k = key_esquema(g)
                if k not in ui_map:
                    ui_map[k] = {
                        "esquema_id": g.get("esquema_id") or k,
                        "numero": g.get("numero"),
                        "nombre": g.get("nombre") or g.get("descripcion"),
                        "url": g.get("url"),
                        "fuente": "historial",
                        "registros": [],
                        **scene_stats(_parse(g.get("scene") or g.get("esquema_scene"))),
                    }
                ui_map[k]["registros"].append(reg.get("numero_registro"))

        durables = (
            sb.table("so_esquemas")
            .select("esquema_id,numero,nombre,url,scene,sin_asignar,version_actual,deleted_at,reporte_id")
            .eq("contrato_id", cid)
            .eq("reporte_id", rid)
            .limit(500)
            .execute()
            .data
            or []
        )
        durable_rows = []
        for d in durables:
            st = scene_stats(_parse(d.get("scene")))
            durable_rows.append({
                "esquema_id": d.get("esquema_id"),
                "numero": d.get("numero"),
                "nombre": d.get("nombre"),
                "url": d.get("url"),
                "sin_asignar": d.get("sin_asignar"),
                "version_actual": d.get("version_actual"),
                "deleted_at": d.get("deleted_at"),
                **st,
            })
            k = str(d.get("esquema_id") or f"num:{d.get('numero')}")
            if k not in ui_map and d.get("url"):
                # Lo que FALTA en UI hoy (solo IndexedDB local, no se mergean durables)
                ui_map[k] = {
                    "esquema_id": d.get("esquema_id"),
                    "numero": d.get("numero"),
                    "nombre": d.get("nombre"),
                    "url": d.get("url"),
                    "fuente": "durable_solo",
                    "registros": [],
                    "sin_asignar": d.get("sin_asignar"),
                    **st,
                }
            elif k in ui_map:
                ui_map[k]["en_durable"] = True

        # Conteos versión
        vers_count = 0
        try:
            for d in durables:
                vs = (
                    sb.table("so_esquema_versiones")
                    .select("version")
                    .eq("contrato_id", cid)
                    .eq("esquema_id", d["esquema_id"])
                    .execute()
                    .data
                    or []
                )
                vers_count += len(vs)
        except Exception as exc:
            vers_count = -1

        shown_ui_hoy = [v for v in ui_map.values() if v.get("fuente") == "historial"]
        missing_from_ui = [v for v in ui_map.values() if v.get("fuente") == "durable_solo"]

        out["reportes"].append({
            "contrato_id": cid,
            "reporte_id": rid,
            "numero_reporte": rep.get("numero_reporte"),
            "n_registros": len(regs),
            "hist_entries": hist_entries,
            "hist_esquema_entries": hist_esquema,
            "hist_esquema_sin_url": hist_sin_url,
            "esquemas_unicos_historial_ui": len(shown_ui_hoy),
            "esquemas_durables": len(durable_rows),
            "esquemas_durables_sin_asignar": sum(1 for d in durable_rows if d.get("sin_asignar")),
            "versiones_total": vers_count,
            "faltan_en_ui_si_no_merge_durables": len(missing_from_ui),
            # Tras mergeEsquemasLista(historial, [], durables): unión por clave.
            "ui_despues_merge_durables": len(shown_ui_hoy) + len(missing_from_ui),
            "lista_historial": [
                {"numero": x.get("numero"), "nombre": x.get("nombre"), "esquema_id": x.get("esquema_id"),
                 "regs": x.get("registros"), "empty": x.get("empty")}
                for x in shown_ui_hoy
            ],
            "lista_durables": [
                {"numero": d.get("numero"), "nombre": d.get("nombre"), "sin_asignar": d.get("sin_asignar"),
                 "empty": d.get("empty"), "esquema_id": d.get("esquema_id")}
                for d in durable_rows
            ],
            "solo_en_durable": [
                {"numero": x.get("numero"), "nombre": x.get("nombre"), "esquema_id": x.get("esquema_id")}
                for x in missing_from_ui
            ],
        })
    return out


def main() -> int:
    if not os.environ.get("AZURE_CREDENTIALS"):
        print("AZURE_CREDENTIALS ausente", file=sys.stderr)
        return 2
    nums = [54, 57, 100, 115]
    if len(sys.argv) > 1:
        nums = [int(x) for x in sys.argv[1].split(",") if x.strip()]
    sb = _azure_supabase()
    report = {
        "ok": True,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "reportes": [inventariar_reporte(sb, n) for n in nums],
    }
    # Global durables
    try:
        all_d = sb.table("so_esquemas").select(
            "contrato_id,reporte_id,esquema_id,numero,nombre,sin_asignar,url,version_actual"
        ).limit(5000).execute().data or []
    except Exception as e:
        all_d = []
        report["durables_error"] = str(e)
    report["so_esquemas_total"] = len(all_d)
    report["so_esquemas_sin_asignar"] = sum(1 for d in all_d if d.get("sin_asignar"))

    out = os.environ.get("OUT", "/tmp/inventario_esquemas_visibles.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    # Resumen
    for block in report["reportes"]:
        for r in block.get("reportes") or []:
            print(
                f"rep#{r['numero_reporte']}: hist_ui={r['esquemas_unicos_historial_ui']} "
                f"durables={r['esquemas_durables']} "
                f"faltan_ui={r['faltan_en_ui_si_no_merge_durables']} "
                f"ui_despues={r.get('ui_despues_merge_durables')} "
                f"hist_sin_url={r['hist_esquema_sin_url']}"
            )
            for s in r.get("solo_en_durable") or []:
                print("  solo_durable", s)
            for s in r.get("lista_historial") or []:
                print("  hist", s)
    print("so_esquemas_total", report["so_esquemas_total"], "sin_asignar", report["so_esquemas_sin_asignar"])
    print("→", out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

