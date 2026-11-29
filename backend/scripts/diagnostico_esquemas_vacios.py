#!/usr/bin/env python3
"""
Diagnóstico de esquemas «vaciados» (escena sin geometría) y candidatos a rescate
desde so_esquema_versiones. Solo lectura salvo --restaurar.

Uso:
  PYTHONPATH=. python3 scripts/diagnostico_esquemas_vacios.py
  PYTHONPATH=. python3 scripts/diagnostico_esquemas_vacios.py --numero 164 --restaurar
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


def _parse(raw):
    if isinstance(raw, (dict, list)):
        return raw
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except Exception:
            return None
    return None


def _scene_stats(scene) -> dict:
    if not isinstance(scene, dict):
        return {"has": False, "objects": 0, "solids": 0, "calcs": 0, "empty": True}
    n_o = len(scene.get("objects") or [])
    n_s = len(scene.get("solids3d") or [])
    n_c = len(scene.get("volumeCalcs") or [])
    return {
        "has": True,
        "objects": n_o,
        "solids": n_s,
        "calcs": n_c,
        "empty": (n_o + n_s + n_c) == 0,
        "version": scene.get("version"),
        "title": scene.get("title"),
    }


def _score(stats: dict) -> int:
    if not stats.get("has"):
        return -1
    return int(stats.get("objects") or 0) + 10 * int(stats.get("solids") or 0) + 5 * int(stats.get("calcs") or 0)


def diagnose(sb, *, numero: Optional[int] = None) -> dict:
    q = sb.table("so_esquemas").select(
        "contrato_id,reporte_id,esquema_id,numero,nombre,url,scene,version_actual,updated_at,sin_asignar"
    )
    if numero is not None:
        q = q.eq("numero", int(numero))
    rows = q.limit(200).execute().data or []

    out_rows = []
    for row in rows:
        scene = _parse(row.get("scene"))
        cur = _scene_stats(scene)
        vers = []
        try:
            vrows = (
                sb.table("so_esquema_versiones")
                .select("version,nombre,scene,url,created_at")
                .eq("esquema_id", row["esquema_id"])
                .eq("contrato_id", row["contrato_id"])
                .order("version", desc=True)
                .limit(50)
                .execute()
                .data
                or []
            )
        except Exception:
            # some schemas may not filter contrato_id
            vrows = (
                sb.table("so_esquema_versiones")
                .select("version,nombre,scene,url,created_at")
                .eq("esquema_id", row["esquema_id"])
                .order("version", desc=True)
                .limit(50)
                .execute()
                .data
                or []
            )
        best = None
        best_score = -1
        for v in vrows:
            st = _scene_stats(_parse(v.get("scene")))
            sc = _score(st)
            vers.append({
                "version": v.get("version"),
                "nombre": v.get("nombre"),
                "created_at": v.get("created_at"),
                "url": v.get("url"),
                "has": st["has"],
                "objects": st["objects"],
                "solids": st["solids"],
                "calcs": st["calcs"],
                "empty": st["empty"],
                "scene_version": st.get("version"),
                "title": st.get("title"),
                "score": sc,
            })
            if sc > best_score:
                best_score = sc
                best = v
        cur_score = _score(cur)
        # Vacío, o la actual es claramente peor que una versión previa.
        needs = best_score > 0 and (cur.get("empty") or best_score > cur_score)
        out_rows.append({
            "contrato_id": row.get("contrato_id"),
            "reporte_id": row.get("reporte_id"),
            "esquema_id": row.get("esquema_id"),
            "numero": row.get("numero"),
            "nombre": row.get("nombre"),
            "url": row.get("url"),
            "version_actual": row.get("version_actual"),
            "updated_at": row.get("updated_at"),
            "sin_asignar": row.get("sin_asignar"),
            "current": cur,
            "current_score": cur_score,
            "versions_count": len(vers),
            "versions": vers[:12],
            "best_version": (best or {}).get("version"),
            "best_score": best_score,
            "needs_restore": needs,
        })

    empty_versions = []
    for r in out_rows:
        for v in r.get("versions") or []:
            if v.get("empty") and (v.get("version") is not None):
                empty_versions.append({
                    "numero": r.get("numero"),
                    "esquema_id": r.get("esquema_id"),
                    "version": v.get("version"),
                    "created_at": v.get("created_at"),
                })
    return {
        "ok": True,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "count": len(out_rows),
        "needs_restore": [r for r in out_rows if r["needs_restore"]],
        "empty_versions": empty_versions,
        "rows": out_rows,
    }


def _patch_historial(sb, *, contrato_id: int, esquema_id: str, numero: Any, entrada: dict) -> int:
    """Actualiza entradas del historial con la escena/url restauradas. Nunca borra."""
    patched = 0
    start = 0
    page = 1000
    while True:
        batch = (
            sb.table("so_registros")
            .select("id,graficos_historial,grafico_url,grafico_numero,grafico_descripcion")
            .eq("contrato_id", int(contrato_id))
            .not_.is_("graficos_historial", "null")
            .range(start, start + page - 1)
            .execute()
            .data
            or []
        )
        for reg in batch:
            hist = _parse(reg.get("graficos_historial")) or []
            if not isinstance(hist, list):
                continue
            changed = False
            new_hist = []
            for g in hist:
                if not isinstance(g, dict):
                    new_hist.append(g)
                    continue
                match = (
                    str(g.get("esquema_id") or "") == str(esquema_id)
                    or (numero is not None and g.get("numero") == numero)
                )
                if not match:
                    new_hist.append(g)
                    continue
                ng = {**g}
                if entrada.get("url"):
                    ng["url"] = entrada["url"]
                if entrada.get("nombre"):
                    ng["nombre"] = entrada["nombre"]
                if entrada.get("scene"):
                    ng["scene"] = entrada["scene"]
                    ng["esquema_scene"] = entrada["scene"]
                ng["esquema_id"] = esquema_id
                ng["origen"] = ng.get("origen") or "esquema"
                ng["kind"] = ng.get("kind") or "esquema"
                new_hist.append(ng)
                changed = True
            if not changed:
                continue
            body = {
                "graficos_historial": new_hist,
                "grafico_url": entrada.get("url") or reg.get("grafico_url"),
                "grafico_numero": numero if numero is not None else reg.get("grafico_numero"),
                "grafico_descripcion": entrada.get("nombre") or reg.get("grafico_descripcion"),
            }
            sb.table("so_registros").update(body).eq("id", reg["id"]).execute()
            patched += 1
        if len(batch) < page:
            break
        start += page
    return patched


def restore(sb, row_meta: dict) -> dict:
    """Restaura la mejor versión (más geometría) sin borrar historial."""
    from sicoe_esquemas_durables import obtener_version, restaurar_version

    eid = row_meta["esquema_id"]
    cid = row_meta["contrato_id"]
    ver = row_meta.get("best_version")
    if ver is None:
        return {"ok": False, "error": "sin best_version"}
    restored = restaurar_version(
        sb,
        contrato_id=int(cid),
        esquema_id=str(eid),
        version=int(ver),
        user_label="rescate_vacio",
    )
    ver_row = obtener_version(
        sb, contrato_id=int(cid), esquema_id=str(eid), version=int(ver)
    ) or {}
    entrada = {
        "url": (restored or {}).get("url") or ver_row.get("url") or row_meta.get("url"),
        "nombre": (restored or {}).get("nombre") or ver_row.get("nombre") or row_meta.get("nombre"),
        "scene": (restored or {}).get("scene") or ver_row.get("scene"),
    }
    n_hist = _patch_historial(
        sb,
        contrato_id=int(cid),
        esquema_id=str(eid),
        numero=row_meta.get("numero"),
        entrada=entrada,
    )
    return {
        "ok": True,
        "esquema_id": eid,
        "numero": row_meta.get("numero"),
        "restored_from_version": ver,
        "historial_patched": n_hist,
        "result_keys": list((restored or {}).keys())[:12],
        "scene_stats": _scene_stats(entrada.get("scene")),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--numero", type=int, default=None)
    ap.add_argument("--restaurar", action="store_true")
    ap.add_argument("--out", default="/tmp/diagnostico_esquemas_vacios.json")
    args = ap.parse_args()
    if not os.environ.get("AZURE_CREDENTIALS"):
        print("AZURE_CREDENTIALS ausente", file=sys.stderr)
        return 2
    sb = _azure_supabase()
    report = diagnose(sb, numero=args.numero)
    restores = []
    if args.restaurar:
        targets = report["needs_restore"]
        if args.numero is not None and not targets:
            # Forzar rescate del número aunque current no esté vacío:
            # usar mejor versión si current score < best.
            for r in report["rows"]:
                cur_sc = _score(r["current"])
                if r.get("best_score", -1) > cur_sc:
                    targets.append(r)
        for t in targets:
            print("restaurando", t.get("numero"), "desde v", t.get("best_version"))
            restores.append(restore(sb, t))
        # Re-diagnose
        report = diagnose(sb, numero=args.numero)
    report["restores"] = restores
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print(json.dumps({
        "count": report["count"],
        "needs_restore": [
            {"numero": r["numero"], "best_version": r["best_version"], "current": r["current"]}
            for r in report["needs_restore"]
        ],
        "restores": restores,
        "rows_brief": [
            {
                "numero": r["numero"],
                "nombre": r["nombre"],
                "current": r["current"],
                "best_version": r["best_version"],
                "best_score": r["best_score"],
                "version_actual": r["version_actual"],
            }
            for r in report["rows"]
        ],
    }, ensure_ascii=False, indent=2))
    print("→", args.out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
