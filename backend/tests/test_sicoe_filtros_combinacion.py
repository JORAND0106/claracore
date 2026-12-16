"""
Contrato de filtros SicoeObra: todos se cruzan (AND).

Casos mínimos exigidos antes de publicación:
  - solo capítulo
  - solo ítem
  - capítulo + ítem (ítem homónimo en varios capítulos)
  - Acta RPO + capítulo
  - validación dos estados mismo nivel (OR)
  - validación dos niveles (AND)
  - editado por (presencia del criterio)
  - sin filtros
"""
from sicoe_capitulos_efectivos import (
    capitulo_efectivo_coincide,
    filtrar_regs_por_capitulos_efectivos,
)
from sicoe_capas_validacion_combinacion import filtrar_registros_capas_agrupadas


def _norm_cap(s):
    return str(s or "").strip().lower()


ETB = "8.ETB REDES SECAS"
CODENSA = "8.CODENSA REDES SECAS"


def _ce_from_reg(reg):
    """Simula capítulo efectivo ya resuelto (como tras Listado)."""
    return str(reg.get("capitulo_efectivo") or reg.get("capitulo") or "").strip()


def test_sin_filtros_conserva_todo():
    regs = [{"id": 1}, {"id": 2}]
    assert filtrar_regs_por_capitulos_efectivos(
        regs, [], cap_efectivo_fn=_ce_from_reg, norm_cap=_norm_cap
    ) == regs


def test_solo_capitulo_efectivo():
    regs = [
        {"id": 1, "capitulo_efectivo": ETB, "item_numero": "8.07"},
        {"id": 2, "capitulo_efectivo": CODENSA, "item_numero": "8.07"},
    ]
    out = filtrar_regs_por_capitulos_efectivos(
        regs, [ETB], cap_efectivo_fn=_ce_from_reg, norm_cap=_norm_cap
    )
    assert [r["id"] for r in out] == [1]


def test_solo_item_sin_capitulo_deja_homonimos():
    """Sin filtro de capítulo, el ítem 8.07 puede venir de varios capítulos."""
    regs = [
        {"id": 1, "capitulo_efectivo": ETB, "item_numero": "8.07"},
        {"id": 2, "capitulo_efectivo": CODENSA, "item_numero": "8.07"},
        {"id": 3, "capitulo_efectivo": ETB, "item_numero": "8.01"},
    ]
    solo_item = [r for r in regs if str(r.get("item_numero")) == "8.07"]
    assert [r["id"] for r in solo_item] == [1, 2]


def test_capitulo_mas_item_homonimo_caso_captura():
    """
    Capítulo 8.ETB + ítem 8.07: no debe aparecer CODENSA aunque el SQL
    expandido hubiera traído el 8.07 por OR de ítems del Listado.
    """
    # Universo tras SQL defectuoso (OR ítems): ambos capítulos con 8.07
    candidatos = [
        {
            "id": 35106,
            "capitulo": CODENSA,
            "capitulo_efectivo": CODENSA,
            "item_numero": "8.07",
            "reporte": "CANTIDADES CODENSA AJUSTE",
        },
        {
            "id": 99,
            "capitulo": ETB,
            "capitulo_efectivo": ETB,
            "item_numero": "8.07",
        },
        {
            "id": 100,
            "capitulo": ETB,
            "capitulo_efectivo": ETB,
            "item_numero": "8.01",
        },
    ]
    # AND ítem (como en SQL de ítem) + postfiltro capítulo efectivo
    con_item = [r for r in candidatos if str(r.get("item_numero")) == "8.07"]
    out = filtrar_regs_por_capitulos_efectivos(
        con_item, [ETB], cap_efectivo_fn=_ce_from_reg, norm_cap=_norm_cap
    )
    assert [r["id"] for r in out] == [99]
    assert all(r["capitulo_efectivo"] == ETB for r in out)


def test_acta_rpo_mas_capitulo():
    regs = [
        {"id": 1, "acta_rpo_id": 76, "capitulo_efectivo": ETB},
        {"id": 2, "acta_rpo_id": 76, "capitulo_efectivo": CODENSA},
        {"id": 3, "acta_rpo_id": 10, "capitulo_efectivo": ETB},
    ]
    por_acta = [r for r in regs if r.get("acta_rpo_id") == 76]
    out = filtrar_regs_por_capitulos_efectivos(
        por_acta, [ETB], cap_efectivo_fn=_ce_from_reg, norm_cap=_norm_cap
    )
    assert [r["id"] for r in out] == [1]


def test_validacion_dos_estados_mismo_nivel_or():
    capas = [
        {"nivel": 4, "estado": "Aprobado"},
        {"nivel": 4, "estado": "No Revisado"},
    ]

    def cumple(reg, capa):
        return str(reg.get("nivel4_estado") or "") == str(capa.get("estado") or "")

    def campo(c):
        return f"nivel{int(c['nivel'])}_estado"

    regs = [
        {"id": 1, "nivel4_estado": "Aprobado"},
        {"id": 2, "nivel4_estado": "No Revisado"},
        {"id": 3, "nivel4_estado": "Pendiente"},
    ]
    out = filtrar_registros_capas_agrupadas(
        regs, capas, campo_fn=campo, cumple_capa_fn=cumple
    )
    assert [r["id"] for r in out] == [1, 2]


def test_validacion_dos_niveles_and():
    capas = [
        {"nivel": 1, "estado": "Aprobado"},
        {"nivel": 4, "estado": "Aprobado"},
        {"nivel": 4, "estado": "No Revisado"},
    ]

    def cumple(reg, capa):
        fld = f"nivel{int(capa['nivel'])}_estado"
        return str(reg.get(fld) or "") == str(capa.get("estado") or "")

    def campo(c):
        return f"nivel{int(c['nivel'])}_estado"

    regs = [
        {"id": 1, "nivel1_estado": "Aprobado", "nivel4_estado": "No Revisado"},
        {"id": 2, "nivel1_estado": "Pendiente", "nivel4_estado": "Aprobado"},
    ]
    out = filtrar_registros_capas_agrupadas(
        regs, capas, campo_fn=campo, cumple_capa_fn=cumple
    )
    assert [r["id"] for r in out] == [1]


def test_editado_por_cruza_con_capitulo():
    """Criterio editado_por ∩ capítulo efectivo (AND)."""
    regs = [
        {"id": 1, "editado_por_id": 5, "capitulo_efectivo": ETB},
        {"id": 2, "editado_por_id": 5, "capitulo_efectivo": CODENSA},
        {"id": 3, "editado_por_id": 9, "capitulo_efectivo": ETB},
    ]
    por_editor = [r for r in regs if r.get("editado_por_id") == 5]
    out = filtrar_regs_por_capitulos_efectivos(
        por_editor, [ETB], cap_efectivo_fn=_ce_from_reg, norm_cap=_norm_cap
    )
    assert [r["id"] for r in out] == [1]


def test_corte_cruza_con_item():
    """Criterio corte_id ∩ ítem (AND), espejo del modal."""
    regs = [
        {"id": 1, "corte_id": 10, "item_numero": "8.07"},
        {"id": 2, "corte_id": 10, "item_numero": "8.01"},
        {"id": 3, "corte_id": 11, "item_numero": "8.07"},
        {"id": 4, "corte_id": 12, "item_numero": "8.07"},
    ]
    por_cortes = [r for r in regs if r.get("corte_id") in (10, 12)]
    out = [r for r in por_cortes if r.get("item_numero") == "8.07"]
    assert [r["id"] for r in out] == [1, 4]


def test_capitulo_efectivo_coincide_normalizado():
    assert capitulo_efectivo_coincide(ETB, [ETB.lower()], norm_cap=_norm_cap)
    assert not capitulo_efectivo_coincide(CODENSA, [ETB], norm_cap=_norm_cap)
