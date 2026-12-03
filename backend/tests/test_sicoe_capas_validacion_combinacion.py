"""Combinación canónica de capas: OR mismo nivel / AND entre niveles."""
from sicoe_capas_validacion_combinacion import (
    agrupar_capas_por_campo,
    filtrar_registros_capas_agrupadas,
    resumen_capas_validacion,
)


def _campo(c):
    nv = c.get("nivel")
    if nv is not None:
        return f"nivel{int(nv)}_estado"
    return c.get("campo")


def test_agrupar_mismo_nivel():
    g = agrupar_capas_por_campo(
        [
            {"nivel": 4, "estado": "Aprobado"},
            {"nivel": 4, "estado": "No Revisado"},
            {"nivel": 2, "estado": "Pendiente"},
        ],
        campo_fn=_campo,
    )
    assert [f for f, _ in g] == ["nivel4_estado", "nivel2_estado"]
    assert len(g[0][1]) == 2


def test_filtrar_or_mismo_nivel():
    capas = [
        {"nivel": 4, "estado": "Aprobado"},
        {"nivel": 4, "estado": "No Revisado"},
    ]

    def cumple(reg, capa):
        return str(reg.get("nivel4_estado") or "") == str(capa.get("estado") or "")

    regs = [
        {"id": 1, "nivel4_estado": "Aprobado"},
        {"id": 2, "nivel4_estado": "No Revisado"},
        {"id": 3, "nivel4_estado": "Pendiente"},
    ]
    out = filtrar_registros_capas_agrupadas(
        regs, capas, campo_fn=_campo, cumple_capa_fn=cumple
    )
    assert [r["id"] for r in out] == [1, 2]


def test_filtrar_and_entre_niveles():
    capas = [
        {"nivel": 1, "estado": "Aprobado"},
        {"nivel": 4, "estado": "Aprobado"},
        {"nivel": 4, "estado": "No Revisado"},
    ]

    def cumple(reg, capa):
        fld = f"nivel{int(capa['nivel'])}_estado"
        return str(reg.get(fld) or "") == str(capa.get("estado") or "")

    regs = [
        {"id": 1, "nivel1_estado": "Aprobado", "nivel4_estado": "No Revisado"},
        {"id": 2, "nivel1_estado": "Pendiente", "nivel4_estado": "Aprobado"},
        {"id": 3, "nivel1_estado": "Aprobado", "nivel4_estado": "Pendiente"},
    ]
    out = filtrar_registros_capas_agrupadas(
        regs, capas, campo_fn=_campo, cumple_capa_fn=cumple
    )
    assert [r["id"] for r in out] == [1]


def test_resumen_aprobado_o_no_revisado():
    txt = resumen_capas_validacion(
        [
            {"nivel": 4, "estado": "Aprobado"},
            {"nivel": 4, "estado": "No Revisado"},
        ],
        campo_fn=_campo,
        etiqueta_fn=lambda c: f"Nivel {c['nivel']} · Interventoría",
    )
    assert txt == "Nivel 4 · Interventoría: Aprobado o No Revisado"


def test_caso_captura_and_global_daba_cero():
    """Reproduce el bug: AND global de Aprobado + No Revisado en N4 → vacío; OR agrupado → datos."""
    capas = [
        {"nivel": 4, "estado": "Aprobado"},
        {"nivel": 4, "estado": "No Revisado"},
    ]
    regs = [
        {"id": 10, "nivel4_estado": "Aprobado"},
        {"id": 11, "nivel4_estado": "No Revisado"},
    ]

    def cumple(reg, capa):
        return str(reg.get("nivel4_estado") or "") == str(capa.get("estado") or "")

    # AND global (bug):
    and_out = [
        r for r in regs if all(cumple(r, c) for c in capas)
    ]
    assert and_out == []

    # Canónico:
    out = filtrar_registros_capas_agrupadas(
        regs, capas, campo_fn=_campo, cumple_capa_fn=cumple
    )
    assert [r["id"] for r in out] == [10, 11]
