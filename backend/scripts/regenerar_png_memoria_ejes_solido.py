# regen: cuadro-ancho + fórmulas completas / 2→3 dec
#!/usr/bin/env python3
"""
# ops: regen tras trapecio medible sin sectores t1..tn (2026-11-29)

# ops: regen tras contorno real / volumen área×altura (2026-11-29)

# ops: regen tras cotas editables + h⊥ trapecio (2026-11-29)

Regenera PNG de memoria con medidas en ejes propios del sólido (C-OUT-03).

- Esquema #235 «Cabezal de Descole» (a9bc610a-…)
- Escena de preliminares (muro e=0,25) si se encuentra por nombre/cálculo

Modos:
  --fetch-only  escribe scene_*.json en OUT
  --upload      sube PNGs compuestos y actualiza historial / so_esquemas
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import traceback
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

ESQUEMA_235_ID = "a9bc610a-a7f8-4d01-88ed-e124fde6034c"
GRAFICO_235 = 235
OUT_DIR = os.environ.get("OUT") or os.environ.get("REGEN_OUT_DIR") or "/tmp/regen-ejes"


def _azure():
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
        raise SystemExit("sin SUPABASE")
    for k in ("AZURE_STORAGE_CONNECTION_STRING", "AZURE_STORAGE_CONTAINER", "AZURE_STORAGE_CONTAINER_PRIVADO"):
        if props.get(k):
            os.environ[k] = props[k]
    return create_client(url, key), props


def _parse_hist(raw) -> List[dict]:
    if isinstance(raw, list):
        return [x for x in raw if isinstance(x, dict)]
    if isinstance(raw, str):
        try:
            j = json.loads(raw)
            return [x for x in j if isinstance(x, dict)] if isinstance(j, list) else []
        except Exception:
            return []
    return []


def _scene_from_entry(g: dict) -> Optional[dict]:
    if not isinstance(g, dict):
        return None
    scene = g.get("scene") or g.get("esquema_scene") or g.get("escena")
    if isinstance(scene, dict) and (scene.get("solids3d") or scene.get("volumeCalcs")):
        return scene
    # Entrada durable: el propio payload puede ser la escena
    if g.get("solids3d") or g.get("volumeCalcs"):
        return g
    return None


def _is_235(g: dict) -> bool:
    if not isinstance(g, dict):
        return False
    if g.get("esquema_id") and str(g["esquema_id"]) == ESQUEMA_235_ID:
        return True
    if g.get("numero") is not None:
        try:
            if int(g["numero"]) == GRAFICO_235:
                return True
        except Exception:
            pass
    nombre = str(g.get("nombre") or g.get("title") or "").lower()
    return "cabezal" in nombre and "descole" in nombre


def _looks_preliminares(g: dict, scene: Optional[dict]) -> bool:
    blob = " ".join(
        str(x or "")
        for x in (
            g.get("nombre"),
            g.get("title"),
            g.get("descripcion"),
            *(
                (c.get("nombre") for c in (scene or {}).get("volumeCalcs") or [])
                if isinstance(scene, dict)
                else []
            ),
        )
    ).lower()
    return "preliminar" in blob


def _regs_for_reporte(sb, reporte_id: int) -> List[dict]:
    try:
        return (
            sb.table("so_registros")
            .select("id,reporte_id,contrato_id,graficos_historial,grafico_url,grafico_numero")
            .eq("reporte_id", int(reporte_id))
            .execute()
            .data
            or []
        )
    except Exception as e:
        print("regs_for_reporte:", e)
        return []


def find_scene_235(sb) -> Tuple[dict, dict]:
    """Returns (entry_meta, scene). Prefer durable so_esquemas then historial."""
    # 1) Durable (columna = scene, no payload)
    try:
        rows = (
            sb.table("so_esquemas")
            .select("contrato_id,esquema_id,numero,nombre,reporte_id,scene,url,version_actual,meta")
            .eq("esquema_id", ESQUEMA_235_ID)
            .limit(5)
            .execute()
            .data
            or []
        )
        print("so_esquemas rows", len(rows), "scene?", bool(rows and rows[0].get("scene")))
        for r in rows:
            scene = _scene_from_entry(r.get("scene") or (r.get("meta") if isinstance(r.get("meta"), dict) else None) or r)
            if scene:
                return r, scene
    except Exception as e:
        print("so_esquemas lookup:", e)

    try:
        vers = (
            sb.table("so_esquema_versiones")
            .select("contrato_id,esquema_id,version,scene,nombre,numero,url,meta")
            .eq("esquema_id", ESQUEMA_235_ID)
            .order("version", desc=True)
            .limit(5)
            .execute()
            .data
            or []
        )
        print("so_esquema_versiones rows", len(vers), "scene?", bool(vers and vers[0].get("scene")))
        for r in vers:
            scene = _scene_from_entry(r.get("scene") or r)
            if scene:
                return r, scene
    except Exception as e:
        print("so_esquema_versiones lookup:", e)

    # 2) Historial en registros del reporte 115 (rescate) y por numero 235
    reporte_ids = []
    try:
        reps = (
            sb.table("so_reportes")
            .select("id,contrato_id,numero_reporte")
            .eq("contrato_id", 3)
            .eq("numero_reporte", 115)
            .limit(5)
            .execute()
            .data
            or []
        )
        reporte_ids = [int(r["id"]) for r in reps]
    except Exception as e:
        print("so_reportes 115:", e)

    regs: List[dict] = []
    for rid in reporte_ids:
        regs.extend(_regs_for_reporte(sb, rid))
    if not regs:
        # Fallback amplio
        try:
            regs = (
                sb.table("so_registros")
                .select("id,reporte_id,contrato_id,graficos_historial,grafico_url,grafico_numero")
                .eq("contrato_id", 3)
                .limit(800)
                .execute()
                .data
                or []
            )
        except Exception as e:
            print("regs contrato 3:", e)
            regs = []

    print("historial regs scanned", len(regs))
    for reg in regs:
        for g in _parse_hist(reg.get("graficos_historial")):
            if not _is_235(g):
                continue
            scene = _scene_from_entry(g)
            if scene:
                meta = dict(g)
                meta["_registro_id"] = reg["id"]
                meta["_contrato_id"] = reg.get("contrato_id") or 3
                return meta, scene
            print("match 235 sin scene en historial", g.get("esquema_id"), g.get("numero"), "keys", list(g.keys())[:12])

    # 3) Blob privado .scene.json / logs valor_anterior
    scene_blob = _try_scene_from_blobs(ESQUEMA_235_ID, GRAFICO_235)
    if scene_blob:
        return {
            "esquema_id": ESQUEMA_235_ID,
            "numero": GRAFICO_235,
            "nombre": "Cabezal de Descole",
            "contrato_id": 3,
            "_rescateFuente": "blob_scene",
        }, scene_blob

    scene_log = _try_scene_from_logs(sb, ESQUEMA_235_ID)
    if scene_log:
        return {
            "esquema_id": ESQUEMA_235_ID,
            "numero": GRAFICO_235,
            "nombre": "Cabezal de Descole",
            "contrato_id": 3,
            "_rescateFuente": "log_campos_modificados",
        }, scene_log

    raise SystemExit("Escena Esquema #235 no encontrada")


def _try_scene_from_blobs(esquema_id: str, numero: int) -> Optional[dict]:
    try:
        from azure.storage.blob import BlobServiceClient

        cs = (os.getenv("AZURE_STORAGE_CONNECTION_STRING") or "").strip()
        if not cs:
            return None
        priv = (os.getenv("AZURE_STORAGE_CONTAINER_PRIVADO") or "claracore-privado").strip()
        bsc = BlobServiceClient.from_connection_string(cs)
        container = bsc.get_container_client(priv)
        prefixes = [
            f"esquemas/3/",
            f"esquemas/3/sicoe-obra/",
            f"esquemas/3/sicoe/",
        ]
        needles = (str(esquema_id), f"grafico_{numero}", str(numero), "235")
        for pref in prefixes:
            for blob in container.list_blobs(name_starts_with=pref):
                name = blob.name or ""
                low = name.lower()
                if not any(n.lower() in low for n in needles):
                    continue
                if not (low.endswith(".scene.json") or "scene" in low.split("/")[-1] or low.endswith(".json")):
                    continue
                try:
                    data = container.get_blob_client(name).download_blob().readall()
                    j = json.loads(data.decode("utf-8"))
                    if isinstance(j, dict) and (j.get("solids3d") or j.get("volumeCalcs") or j.get("objects")):
                        print("scene from blob", name)
                        return j.get("scene") if isinstance(j.get("scene"), dict) else j
                except Exception as e:
                    print("blob read", name, e)
    except Exception as e:
        print("blob scene search:", e)
    return None


def _try_scene_from_logs(sb, esquema_id: str) -> Optional[dict]:
    try:
        rows = (
            sb.table("log_campos_modificados")
            .select("id,valor_anterior,valor_nuevo,detalle,created_at")
            .eq("contrato_id", 3)
            .order("id", desc=True)
            .limit(200)
            .execute()
            .data
            or []
        )
    except Exception as e:
        print("logs lookup:", e)
        return None
    for row in rows:
        for key in ("valor_anterior", "valor_nuevo", "detalle"):
            raw = row.get(key)
            if not raw:
                continue
            text = raw if isinstance(raw, str) else json.dumps(raw, ensure_ascii=False)
            if str(esquema_id) not in text and "Cabezal de Descole" not in text and '"numero": 235' not in text and '"numero":235' not in text:
                continue
            try:
                j = json.loads(text) if isinstance(raw, str) else raw
            except Exception:
                continue
            # Puede ser lista de historial o un dict con scene
            cands = j if isinstance(j, list) else [j]
            for item in cands:
                if not isinstance(item, dict):
                    continue
                if item.get("esquema_id") and str(item.get("esquema_id")) != str(esquema_id):
                    if item.get("numero") not in (235, "235"):
                        continue
                scene = _scene_from_entry(item)
                if scene:
                    print("scene from log", row.get("id"))
                    return scene
                # historial anidado
                for g in _parse_hist(item.get("graficos_historial") or item.get("historial")):
                    if _is_235(g):
                        sc = _scene_from_entry(g)
                        if sc:
                            print("scene from log historial", row.get("id"))
                            return sc
    return None


def find_scene_preliminares(sb) -> Optional[Tuple[dict, dict]]:
    # Durable por nombre
    try:
        rows = (
            sb.table("so_esquemas")
            .select("contrato_id,esquema_id,numero,nombre,scene,url,meta")
            .ilike("nombre", "%preliminar%")
            .limit(10)
            .execute()
            .data
            or []
        )
        for r in rows:
            scene = _scene_from_entry(r.get("scene") or r)
            if scene and (scene.get("solids3d") or scene.get("volumeCalcs")):
                return r, scene
    except Exception as e:
        print("preliminares so_esquemas:", e)

    try:
        regs = (
            sb.table("so_registros")
            .select("id,contrato_id,graficos_historial")
            .eq("contrato_id", 3)
            .limit(800)
            .execute()
            .data
            or []
        )
    except Exception as e:
        print("preliminares regs:", e)
        regs = []
    for reg in regs:
        for g in _parse_hist(reg.get("graficos_historial")):
            scene = _scene_from_entry(g)
            if scene and _looks_preliminares(g, scene):
                meta = dict(g)
                meta["_registro_id"] = reg["id"]
                meta["_contrato_id"] = reg.get("contrato_id") or 3
                return meta, scene
    return None


def upload_public_png(props: dict, path: str, data: bytes) -> str:
    from azure.storage.blob import BlobServiceClient, ContentSettings

    cs = props.get("AZURE_STORAGE_CONNECTION_STRING") or os.environ["AZURE_STORAGE_CONNECTION_STRING"]
    pub = (props.get("AZURE_STORAGE_CONTAINER") or os.getenv("AZURE_STORAGE_CONTAINER") or "claracore").strip()
    bsc = BlobServiceClient.from_connection_string(cs)
    bc = bsc.get_blob_client(pub, path)
    bc.upload_blob(
        data,
        overwrite=True,
        content_settings=ContentSettings(content_type="image/png"),
    )
    acct = None
    for part in cs.split(";"):
        if part.startswith("AccountName="):
            acct = part.split("=", 1)[1]
            break
    if not acct:
        raise SystemExit("AccountName no encontrado")
    return f"https://{acct}.blob.core.windows.net/{pub}/{path}"


def fetch_only() -> int:
    os.makedirs(OUT_DIR, exist_ok=True)
    sb, _props = _azure()
    meta235, scene235 = find_scene_235(sb)
    with open(os.path.join(OUT_DIR, "scene_235.json"), "w", encoding="utf-8") as f:
        json.dump(scene235, f)
    with open(os.path.join(OUT_DIR, "meta_235.json"), "w", encoding="utf-8") as f:
        json.dump(
            {
                "esquema_id": meta235.get("esquema_id") or ESQUEMA_235_ID,
                "numero": meta235.get("numero") or GRAFICO_235,
                "nombre": meta235.get("nombre") or "Cabezal de Descole",
                "contrato_id": meta235.get("contrato_id") or meta235.get("_contrato_id") or 3,
                "n_solids": len(scene235.get("solids3d") or []),
                "n_calcs": len(scene235.get("volumeCalcs") or []),
            },
            f,
            indent=2,
            ensure_ascii=False,
            default=str,
        )
    print("scene_235 ok", len(scene235.get("solids3d") or []), "solids", len(scene235.get("volumeCalcs") or []), "calcs")

    pre = find_scene_preliminares(sb)
    if pre:
        meta_p, scene_p = pre
        with open(os.path.join(OUT_DIR, "scene_preliminares.json"), "w", encoding="utf-8") as f:
            json.dump(scene_p, f)
        with open(os.path.join(OUT_DIR, "meta_preliminares.json"), "w", encoding="utf-8") as f:
            json.dump(
                {
                    "esquema_id": meta_p.get("esquema_id"),
                    "numero": meta_p.get("numero"),
                    "nombre": meta_p.get("nombre") or meta_p.get("title"),
                    "contrato_id": meta_p.get("contrato_id") or meta_p.get("_contrato_id") or 3,
                    "n_solids": len(scene_p.get("solids3d") or []),
                    "n_calcs": len(scene_p.get("volumeCalcs") or []),
                },
                f,
                indent=2,
                ensure_ascii=False,
                default=str,
            )
        print("scene_preliminares ok", len(scene_p.get("solids3d") or []), "solids")
    else:
        print("scene_preliminares: no encontrada en prod (se omitirá)")
    return 0


def _patch_historial_url(sb, contrato_id: int, esquema_id: str, numero: int, url_bust: str) -> List[dict]:
    patched = []
    # Buscar registros con este esquema
    q = (
        sb.table("so_registros")
        .select("id,numero_registro,grafico_url,grafico_numero,graficos_historial,cantidad_total,bloqueado,nivel1_estado,contrato_id,reporte_id")
        .eq("contrato_id", contrato_id)
        .not_.is_("graficos_historial", "null")
        .limit(800)
        .execute()
        .data
        or []
    )
    for reg in q:
        hist = _parse_hist(reg.get("graficos_historial"))
        if not any(
            (g.get("esquema_id") and str(g["esquema_id"]) == str(esquema_id))
            or (g.get("numero") is not None and int(g.get("numero") or -1) == numero)
            for g in hist
        ):
            continue
        before = {
            "cantidad_total": reg.get("cantidad_total"),
            "bloqueado": reg.get("bloqueado"),
            "nivel1_estado": reg.get("nivel1_estado"),
        }
        new_hist = []
        for g in hist:
            match = (g.get("esquema_id") and str(g["esquema_id"]) == str(esquema_id)) or (
                g.get("numero") is not None and int(g.get("numero") or -1) == numero
            )
            if match:
                g2 = dict(g)
                g2["url"] = url_bust
                g2["numero"] = numero
                g2["origen"] = g2.get("origen") or "esquema"
                g2["kind"] = g2.get("kind") or "esquema"
                new_hist.append(g2)
            else:
                new_hist.append(g)
        body = {
            "grafico_url": url_bust,
            "grafico_numero": numero,
            "graficos_historial": new_hist,
        }
        sb.table("so_registros").update(body).eq("id", reg["id"]).execute()
        after = (
            sb.table("so_registros")
            .select("id,grafico_url,cantidad_total,bloqueado,nivel1_estado")
            .eq("id", reg["id"])
            .single()
            .execute()
            .data
        )
        patched.append({
            "registro_id": reg["id"],
            "cantidad_intacta": before["cantidad_total"] == after.get("cantidad_total"),
            "sellado_intacto": before["bloqueado"] == after.get("bloqueado")
            and before["nivel1_estado"] == after.get("nivel1_estado"),
            "url": after.get("grafico_url"),
        })
    # Actualizar so_esquemas.url si existe
    try:
        sb.table("so_esquemas").update({"url": url_bust}).eq("esquema_id", esquema_id).eq(
            "contrato_id", contrato_id
        ).execute()
    except Exception as e:
        print("so_esquemas url update:", e)
    return patched


def upload() -> int:
    os.makedirs(OUT_DIR, exist_ok=True)
    sb, props = _azure()
    results: Dict[str, Any] = {"ok": True, "items": []}

    png235 = os.path.join(OUT_DIR, "memoria_esquema_235.png")
    meta235_path = os.path.join(OUT_DIR, "meta_235.json")
    if not os.path.isfile(png235):
        print(json.dumps({"ok": False, "error": "memoria_esquema_235.png ausente"}))
        return 2
    data = open(png235, "rb").read()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        return 3
    meta235 = {}
    if os.path.isfile(meta235_path):
        meta235 = json.load(open(meta235_path, encoding="utf-8"))
    cid = int(meta235.get("contrato_id") or 3)
    blob_path = f"{cid}/graficos/grafico_{GRAFICO_235}.png"
    url = upload_public_png(props, blob_path, data)
    url_bust = f"{url}?v={int(datetime.now(timezone.utc).timestamp())}"
    patched = _patch_historial_url(sb, cid, ESQUEMA_235_ID, GRAFICO_235, url_bust)
    results["items"].append({
        "kind": "esquema_235",
        "blob_path": blob_path,
        "url": url_bust,
        "png_bytes": len(data),
        "n_patched": len(patched),
        "patched": patched,
    })

    png_pre = os.path.join(OUT_DIR, "memoria_preliminares.png")
    meta_pre_path = os.path.join(OUT_DIR, "meta_preliminares.json")
    if os.path.isfile(png_pre) and os.path.isfile(meta_pre_path):
        meta_pre = json.load(open(meta_pre_path, encoding="utf-8"))
        data_p = open(png_pre, "rb").read()
        cid_p = int(meta_pre.get("contrato_id") or cid)
        num_p = int(meta_pre.get("numero") or 0)
        eid_p = meta_pre.get("esquema_id")
        if num_p and eid_p:
            blob_p = f"{cid_p}/graficos/grafico_{num_p}.png"
            url_p = upload_public_png(props, blob_p, data_p)
            url_pb = f"{url_p}?v={int(datetime.now(timezone.utc).timestamp())}"
            patched_p = _patch_historial_url(sb, cid_p, str(eid_p), num_p, url_pb)
            results["items"].append({
                "kind": "preliminares",
                "blob_path": blob_p,
                "url": url_pb,
                "png_bytes": len(data_p),
                "n_patched": len(patched_p),
                "patched": patched_p,
            })
        else:
            # Solo artifact; no overwrite sin número/id
            results["items"].append({
                "kind": "preliminares",
                "uploaded": False,
                "reason": "sin numero/esquema_id; PNG queda en artifact",
                "png_bytes": len(data_p),
            })

    path = os.path.join(OUT_DIR, "regen_memoria_ejes_resultado.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2, ensure_ascii=False, default=str)
    print(json.dumps(results, indent=2, default=str))
    ok235 = any(i.get("kind") == "esquema_235" and i.get("n_patched", 0) >= 0 for i in results["items"])
    return 0 if results["ok"] and ok235 else 5


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fetch-only", action="store_true")
    ap.add_argument("--upload", action="store_true")
    args = ap.parse_args()
    if args.fetch_only:
        return fetch_only()
    if args.upload:
        return upload()
    print("Indique --fetch-only o --upload")
    return 1


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception:
        traceback.print_exc()
        raise

# bump: regen sin Volumen= 20261129T195103Z
