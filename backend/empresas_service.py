"""Capa Empresa (Fase 1): estructura, vínculo opcional con contratos y bienvenida.

Un contrato sin empresa_id conserva el comportamiento actual.
Este módulo no asigna contratos por sí solo.
"""
from __future__ import annotations

from typing import Any, Iterable, Optional


def _norm(value: Any) -> str:
    return str(value or "").strip()


def nit_empresa_valido(nit: Any, *, obligatorio: bool = False) -> Optional[str]:
    """NIT con números y dígito de verificación. Vacío se permite al editar una empresa existente."""
    text = _norm(nit)
    if not text:
        if obligatorio:
            raise ValueError("El NIT de la empresa es obligatorio.")
        return None
    compact = text.replace(".", "").replace(" ", "")
    if "-" not in compact:
        raise ValueError("El NIT debe incluir el dígito de verificación, por ejemplo 901253213-6.")
    cuerpo, _, dv = compact.partition("-")
    if not cuerpo.isdigit() or not dv.isdigit() or len(dv) != 1 or len(cuerpo) < 5:
        raise ValueError("El NIT debe tener números y un dígito de verificación.")
    return f"{cuerpo}-{dv}"


def nombre_empresa_valido(nombre: Any) -> str:
    text = _norm(nombre)
    if not text:
        raise ValueError("El nombre de la empresa es obligatorio.")
    return text


def empleador_valido(nombre: Any, nit: Any) -> tuple[str, str]:
    nom = _norm(nombre)
    nit_txt = _norm(nit)
    if not nom:
        raise ValueError("El nombre del empleador es obligatorio.")
    if not nit_txt:
        raise ValueError("El NIT del empleador es obligatorio.")
    return nom, nit_txt


def ids_contratos_de_usuario(
    contrato_principal: Any,
    contratos_adicionales: Iterable[Any],
) -> list[int]:
    """Misma base de acceso que el ingreso actual: adicionales, o el principal si no hay lista."""
    ids: list[int] = []
    seen = set()
    for raw in contratos_adicionales or []:
        try:
            cid = int(raw)
        except (TypeError, ValueError):
            continue
        if cid not in seen:
            seen.add(cid)
            ids.append(cid)
    if ids:
        return ids
    try:
        if contrato_principal is not None and str(contrato_principal).strip() != "":
            return [int(contrato_principal)]
    except (TypeError, ValueError):
        return []
    return []


def decidir_bienvenida_desarrollador(empresas: list) -> dict:
    """El Desarrollador ve el selector de empresas solo si ya existe al menos una."""
    if not empresas:
        return {"mostrar": False, "motivo": "sin_empresas", "modo": "desarrollador"}
    return {"mostrar": True, "motivo": "desarrollador", "modo": "desarrollador"}


def decidir_bienvenida(
    *,
    es_desarrollador: bool,
    contratos: list[dict],
) -> dict:
    """Bienvenida de un usuario que no es Desarrollador, solo si todos sus contratos son de la misma empresa."""
    if es_desarrollador:
        return {"mostrar": False, "motivo": "desarrollador"}
    if not contratos:
        return {"mostrar": False, "motivo": "sin_contratos"}
    empresa_ids = []
    for c in contratos:
        eid = c.get("empresa_id")
        if eid is None or str(eid).strip() == "":
            return {"mostrar": False, "motivo": "contrato_sin_empresa"}
        try:
            empresa_ids.append(int(eid))
        except (TypeError, ValueError):
            return {"mostrar": False, "motivo": "contrato_sin_empresa"}
    unicos = set(empresa_ids)
    if len(unicos) != 1:
        return {"mostrar": False, "motivo": "empresas_distintas"}
    return {"mostrar": True, "motivo": "misma_empresa", "empresa_id": empresa_ids[0]}


def contrato_publico(row: dict) -> dict:
    return {
        "id": row.get("id"),
        "numero": row.get("numero"),
        "contratista": row.get("contratista"),
        "nit": row.get("nit"),
        "interventoria": row.get("interventoria"),
        "fase": row.get("fase") or "PRESUPUESTO",
        "empresa_id": row.get("empresa_id"),
        "logo_contratista": row.get("logo_contratista"),
        "logo_interventoria": row.get("logo_interventoria"),
        "logo_entidad": row.get("logo_entidad"),
    }
