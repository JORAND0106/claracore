#!/usr/bin/env python3
"""Estado vivo del reporte 83 / esquemas relacionados. Solo lectura."""
import json, os, sys
from datetime import datetime, timezone

def _azure_supabase():
    from azure.identity import ClientSecretCredential
    from azure.mgmt.web import WebSiteManagementClient
    from supabase import create_client
    creds = json.loads(os.environ["AZURE_CREDENTIALS"])
    credential = ClientSecretCredential(creds["tenantId"], creds["clientId"], creds["clientSecret"])
    client = WebSiteManagementClient(credential, creds["subscriptionId"])
    rg=None
    for site in client.web_apps.list():
        if site.name=="claracore-backend":
            parts=site.id.split("/")
            rg=parts[parts.index("resourceGroups")+1]; break
    props=dict(client.web_apps.list_application_settings(rg,"claracore-backend").properties or {})
    return create_client(props["SUPABASE_URL"].rstrip("/"), props.get("SUPABASE_KEY") or props["SUPABASE_SERVICE_ROLE_KEY"])

def parse(raw):
    if isinstance(raw,(dict,list)): return raw
    if isinstance(raw,str):
        try: return json.loads(raw)
        except: return None
    return None

def stats(scene):
    if not isinstance(scene,dict): return {"empty":True,"objects":0,"solids":0,"calcs":0}
    o=len(scene.get("objects") or []); s=len(scene.get("solids3d") or []); c=len(scene.get("volumeCalcs") or [])
    return {"empty": o+s+c==0, "objects":o, "solids":s, "calcs":c, "title":scene.get("title")}

sb=_azure_supabase()
rep = sb.table("so_reportes").select("id,numero_reporte,contrato_id").eq("numero_reporte",83).limit(5).execute().data or []
print("reportes_83", rep)
out={"reportes":rep, "registros":[], "esquemas_en_historial":[], "durables":[]}
for r in rep:
  regs=sb.table("so_registros").select("id,numero_registro,grafico_url,grafico_numero,grafico_descripcion,graficos_historial").eq("reporte_id", r["id"]).limit(500).execute().data or []
  for reg in regs:
    hist=parse(reg.get("graficos_historial")) or []
    esqs=[]
    for g in hist if isinstance(hist,list) else []:
      if not isinstance(g,dict): continue
      origen=str(g.get("origen") or "").lower(); kind=str(g.get("kind") or "").lower()
      if origen=="esquema" or kind=="esquema" or g.get("esquema_id") or g.get("scene"):
        st=stats(parse(g.get("scene") or g.get("esquema_scene")))
        esqs.append({"numero":g.get("numero"),"nombre":g.get("nombre"),"esquema_id":g.get("esquema_id"),"url":g.get("url"),**st})
    out["registros"].append({"id":reg["id"],"numero_registro":reg["numero_registro"],"grafico_numero":reg.get("grafico_numero"),"n_esquemas":len(esqs),"esquemas":esqs})
    for e in esqs:
      e2={**e,"registro_id":reg["id"],"numero_registro":reg["numero_registro"],"reporte_id":r["id"]}
      out["esquemas_en_historial"].append(e2)

durs=sb.table("so_esquemas").select("numero,nombre,esquema_id,reporte_id,sin_asignar,url,scene,version_actual,updated_at").limit(50).execute().data or []
for drow in durs:
  st=stats(parse(drow.get("scene")))
  # reporte numero
  rn=None
  try:
    rr=sb.table("so_reportes").select("numero_reporte").eq("id", drow["reporte_id"]).limit(1).execute().data or []
    rn=rr[0]["numero_reporte"] if rr else None
  except: pass
  out["durables"].append({**{k:drow.get(k) for k in ("numero","nombre","esquema_id","reporte_id","sin_asignar","url","version_actual","updated_at")}, "numero_reporte":rn, **st})

path=os.environ.get("OUT","/tmp/estado_reporte83.json")
json.dump(out, open(path,"w"), ensure_ascii=False, indent=2)
print(json.dumps({
  "n_registros": len(out["registros"]),
  "regs_con_esquema": sum(1 for r in out["registros"] if r["n_esquemas"]),
  "esquemas_hist": out["esquemas_en_historial"],
  "durables":[{k:x[k] for k in x if k!='url'} for x in out["durables"]],
}, ensure_ascii=False, indent=2)[:5000])
print("→", path)
