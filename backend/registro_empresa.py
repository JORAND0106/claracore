"""Código de acceso por empresa para el registro público.

El código se guarda para poder verlo y copiarlo en el panel.
La validación y el límite de intentos ocurren en el servidor.
"""
from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

ALFABETO = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
MAX_FALLOS = 5
BLOQUEO_MINUTOS = 15
MSG_CODIGO = "El código no es válido. Revíselo e inténtelo de nuevo."
MSG_BLOQUEO = "Hubo varios intentos seguidos. Espere unos minutos y vuelva a intentarlo."
MSG_SQL = "El registro con código de empresa todavía no está disponible."


def normalizar_codigo(valor: Any) -> str:
    texto = str(valor or "").upper()
    return "".join(ch for ch in texto if ch in ALFABETO)


def formatear_codigo(valor: Any) -> str:
    limpio = normalizar_codigo(valor)
    if len(limpio) != 8:
        return limpio
    return f"{limpio[:4]}-{limpio[4:]}"


def generar_codigo() -> str:
    crudo = "".join(secrets.choice(ALFABETO) for _ in range(8))
    return formatear_codigo(crudo)


def ahora_utc() -> datetime:
    return datetime.now(timezone.utc)


def _parse_fecha(valor: Any) -> Optional[datetime]:
    if not valor:
        return None
    if isinstance(valor, datetime):
        return valor if valor.tzinfo else valor.replace(tzinfo=timezone.utc)
    texto = str(valor).replace("Z", "+00:00")
    try:
        fecha = datetime.fromisoformat(texto)
    except ValueError:
        return None
    return fecha if fecha.tzinfo else fecha.replace(tzinfo=timezone.utc)


def origen_bloqueado(fila: Optional[dict], ahora: Optional[datetime] = None) -> bool:
    if not fila:
        return False
    hasta = _parse_fecha(fila.get("bloqueado_hasta"))
    if not hasta:
        return False
    return hasta > (ahora or ahora_utc())


def siguiente_fallo(fila: Optional[dict], ahora: Optional[datetime] = None) -> dict:
    momento = ahora or ahora_utc()
    fallos = int((fila or {}).get("fallos") or 0) + 1
    bloqueo = None
    if fallos >= MAX_FALLOS:
        bloqueo = (momento + timedelta(minutes=BLOQUEO_MINUTOS)).isoformat()
        fallos = 0
    return {
        "fallos": fallos,
        "bloqueado_hasta": bloqueo,
        "actualizado_en": momento.isoformat(),
    }


def buscar_empresa_por_codigo(sb, codigo: str) -> Optional[dict]:
    limpio = normalizar_codigo(codigo)
    if len(limpio) != 8:
        return None
    formateado = formatear_codigo(limpio)
    rows = (
        sb.table("empresas")
        .select("id, nombre, codigo_acceso")
        .eq("codigo_acceso", formateado)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def leer_intento(sb, origen: str) -> Optional[dict]:
    rows = (
        sb.table("registro_codigo_intentos")
        .select("origen, fallos, bloqueado_hasta")
        .eq("origen", origen)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def guardar_intento(sb, origen: str, datos: dict) -> None:
    payload = {"origen": origen, **datos}
    existente = leer_intento(sb, origen)
    if existente:
        sb.table("registro_codigo_intentos").update(datos).eq("origen", origen).execute()
    else:
        sb.table("registro_codigo_intentos").insert(payload).execute()


def limpiar_intentos(sb, origen: str) -> None:
    sb.table("registro_codigo_intentos").delete().eq("origen", origen).execute()


def codigo_unico(sb) -> str:
    for _ in range(12):
        codigo = generar_codigo()
        rows = (
            sb.table("empresas")
            .select("id")
            .eq("codigo_acceso", codigo)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not rows:
            return codigo
    raise RuntimeError("No se pudo generar un código único.")
