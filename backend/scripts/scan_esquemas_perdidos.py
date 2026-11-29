#!/usr/bin/env python3
"""
Escaneo de esquemas SicoeObra que desaparecieron del historial vivo
pero siguen en logs de modificaciones (desde la regla C-OUT-18 / no borrar).

No restaura nada por sí solo: escribe inventario JSON para rescate selectivo.
"""
from __future__ import annotations

import json
import os
import sys
import traceback
from datetime import datetime, timezone
from typing import Any, Dict, List, Set

OUT_DIR = os.environ.get("RESCATE_OUT_DIR") or "/tmp/rescate_esquema_115"
# Fecha aproximada de la regla «un esquema no se borra» (PR Sin asignar / C-OUT-18).
SINCE = (os.environ.get("SCAN_ESQUEMAS_SINCE") or "2025-11-01T00:00:00Z").strip()


def _azure_supabase():
    from azure.identity import ClientSecretCredential
    from azure.mgmt.web import WebSiteManagementClient
    from supabase import create_client

    creds = json.loads(os.environ["AZURE_CREDENTIALS"])
    credential = ClientSecretCredential(creds["tenantId"], creds["clientId"], creds["clientSecret"])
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
    return create_client(url, key), props, rg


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


def _parse_hist(raw) -> List[dict]:
    j = _parse_jsonish(raw)
    if isinstance(j, list):
        return [x for x in j if isinstance(x, dict)]
    return []


def _es_entrada_esquema(g: dict) -> bool:
    if not isinstance(g, dict):
        return False
    origen = str(g.get("origen") or "").lower()
    kind = str(g.get("kind") or "").lower()
    if kind in ("esquema-pdf", "esquema-dxf", "esquema-scene", "memoria-calculo", "grafico-isometrico"):
        return False
    if origen == "esquema" or kind == "esquema" or g.get("esquema_id"):
        return True
    scene = g.get("scene") or g.get("esquema_scene")
    if isinstance(scene, dict) and scene.get("volumeCalcs") and (g.get("url") or g.get("numero") is not None):
        return True
    return False


def _eid(g: dict) -> str:
    if g.get("esquema_id"):
        return str(g["esquema_id"])
    if g.get("numero") is not None:
        return f"num:{g.get('numero')}"
    return f"url:{(g.get('url') or '')[:80]}"


def main() -> int:
    os.makedirs(OUT_DIR, exist_ok=True)
    out: Dict[str, Any] = {
        "ts": datetime.now(timezone.utc).isoformat(),
        "since": SINCE,
        "perdidos": [],
        "vivos_por_eid": {},
        "error": None,
    }
    try:
        sb, _props, rg = _azure_supabase()
        out["azure_rg"] = rg
    except Exception as e:
        out["error"] = str(e)
        out["traceback"] = traceback.format_exc()
        path = os.path.join(OUT_DIR, "scan_esquemas_perdidos.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(out, f, indent=2, default=str, ensure_ascii=False)
        print(json.dumps(out, indent=2, default=str)[:8000])
        return 2

    # 1) Esquemas vivos en so_registros
    vivos: Dict[str, Dict[str, Any]] = {}
    try:
        # Paginación ligera por contrato recientes / todos con historial no vacío es costoso;
        # tomamos logs recientes y cruzamos.
        regs = (
            sb.table("so_registros")
            .select("id,contrato_id,reporte_id,numero_registro,grafico_numero,graficos_historial")
            .not_.is_("graficos_historial", "null")
            .limit(5000)
            .execute()
            .data
        ) or []
        for reg in regs:
            for g in _parse_hist(reg.get("graficos_historial")):
                if not _es_entrada_esquema(g):
                    continue
                eid = _eid(g)
                vivos.setdefault(eid, {
                    "esquema_id": g.get("esquema_id"),
                    "numero": g.get("numero"),
                    "nombre": g.get("nombre") or g.get("descripcion"),
                    "url": g.get("url"),
                    "registros": [],
                })
                vivos[eid]["registros"].append({
                    "registro_id": reg.get("id"),
                    "reporte_id": reg.get("reporte_id"),
                    "contrato_id": reg.get("contrato_id"),
                    "numero_registro": reg.get("numero_registro"),
                })
        out["n_registros_muestreados"] = len(regs)
        out["n_esquemas_vivos"] = len(vivos)
        out["vivos_por_eid"] = {k: {"n_regs": len(v["registros"]), "numero": v.get("numero"), "nombre": v.get("nombre")} for k, v in list(vivos.items())[:200]}
    except Exception as e:
        out["error_vivos"] = str(e)

    # 2) Candidatos en logs desde SINCE
    vistos_log: Dict[str, Dict[str, Any]] = {}
    try:
        select_cols = (
            "id,created_at,usuario_nombre,accion,modulo,entidad_tipo,entidad_id,"
            "detalle,valor_anterior,valor_nuevo,contrato_id"
        )
        rows = (
            sb.table("logs")
            .select(select_cols)
            .eq("modulo", "SICOE")
            .eq("entidad_tipo", "registro")
            .gte("created_at", SINCE)
            .order("created_at", desc=True)
            .limit(3000)
            .execute()
            .data
        ) or []
        out["n_logs"] = len(rows)
        for row in rows:
            for key in ("valor_anterior", "valor_nuevo"):
                snap = _parse_jsonish(row.get(key))
                if not isinstance(snap, dict):
                    continue
                for g in _parse_hist(snap.get("graficos_historial")):
                    if not _es_entrada_esquema(g):
                        continue
                    if not (g.get("url") or g.get("scene") or g.get("esquema_scene")):
                        continue
                    eid = _eid(g)
                    prev = vistos_log.get(eid)
                    cand = {
                        "esquema_id": g.get("esquema_id"),
                        "numero": g.get("numero"),
                        "nombre": g.get("nombre") or g.get("descripcion"),
                        "url": g.get("url"),
                        "tiene_scene": bool(g.get("scene") or g.get("esquema_scene")),
                        "contrato_id": row.get("contrato_id") or snap.get("contrato_id"),
                        "reporte_id": snap.get("reporte_id"),
                        "log_id": row.get("id"),
                        "log_at": row.get("created_at"),
                        "usuario": row.get("usuario_nombre"),
                        "fuente": key,
                    }
                    if not prev or (cand.get("log_at") or "") > (prev.get("log_at") or ""):
                        vistos_log[eid] = cand
    except Exception as e:
        out["error_logs"] = str(e)
        out["traceback"] = traceback.format_exc()

    perdidos = []
    for eid, cand in vistos_log.items():
        if eid in vivos:
            continue
        # También: vivo sin URL/scene no cuenta; ya filtrado
        perdidos.append(cand)

    out["n_candidatos_en_logs"] = len(vistos_log)
    out["n_perdidos"] = len(perdidos)
    out["perdidos"] = sorted(perdidos, key=lambda x: x.get("log_at") or "", reverse=True)

    path = os.path.join(OUT_DIR, "scan_esquemas_perdidos.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2, default=str, ensure_ascii=False)
    print(json.dumps({
        "ok": True,
        "n_perdidos": out["n_perdidos"],
        "n_esquemas_vivos": out.get("n_esquemas_vivos"),
        "n_logs": out.get("n_logs"),
        "perdidos_top": out["perdidos"][:20],
        "out": path,
    }, indent=2, default=str, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception:
        traceback.print_exc()
        raise
