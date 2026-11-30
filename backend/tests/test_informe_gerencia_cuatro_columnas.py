"""Partición exclusiva CC-GER-001 y regla canónica (sin Supabase)."""
from informe_gerencia_cuatro_columnas import (
    COL_ACTA_ANTERIOR,
    COL_PEND_INTERV,
    COL_PRESENTE,
    COL_RECH_INTERV,
    clasificar_columna_gerencia,
    registro_valorizable,
)


def _reg(**kw):
    base = {
        "capitulo": "1. PAVIMENTOS",
        "item_numero": "1.01",
        "cantidad_total": 10,
        "acta_rpo_id": 100,
        "nivel1_estado": "Aprobado",
        "nivel2_estado": "Aprobado",
        "nivel3_estado": "Aprobado",
        "nivel4_estado": None,
        "nivel5_estado": None,
        "nivel6_estado": None,
    }
    base.update(kw)
    return base


def test_presente_acta_cualquier_estado():
    r = _reg(acta_rpo_id=50, nivel3_estado="Pendiente")
    assert (
        clasificar_columna_gerencia(
            r,
            presente_id=50,
            ids_anteriores={40, 30},
            campo_max="nivel3_estado",
            niveles_activos=[1, 2, 3],
        )
        == COL_PRESENTE
    )


def test_acta_anterior_sellada_interventoria():
    r = _reg(acta_rpo_id=40)
    assert (
        clasificar_columna_gerencia(
            r,
            presente_id=50,
            ids_anteriores={40},
            campo_max="nivel3_estado",
            niveles_activos=[1, 2, 3],
        )
        == COL_ACTA_ANTERIOR
    )


def test_pendiente_y_rechazado_interventoria():
    pend = _reg(acta_rpo_id=40, nivel3_estado="Pendiente")
    rech = _reg(acta_rpo_id=40, nivel3_estado="Rechazado")
    assert (
        clasificar_columna_gerencia(
            pend,
            presente_id=50,
            ids_anteriores={40},
            campo_max="nivel3_estado",
            niveles_activos=[1, 2, 3],
        )
        == COL_PEND_INTERV
    )
    assert (
        clasificar_columna_gerencia(
            rech,
            presente_id=50,
            ids_anteriores={40},
            campo_max="nivel3_estado",
            niveles_activos=[1, 2, 3],
        )
        == COL_RECH_INTERV
    )


def test_previo_pendiente_nivel_inferior_va_a_presente():
    """N1 pendiente, N3 no revisado → no es pendiente de interventoría."""
    r = _reg(
        acta_rpo_id=40,
        nivel1_estado="Pendiente",
        nivel2_estado="No Revisado",
        nivel3_estado="No Revisado",
    )
    assert (
        clasificar_columna_gerencia(
            r,
            presente_id=50,
            ids_anteriores={40},
            campo_max="nivel3_estado",
            niveles_activos=[1, 2, 3],
        )
        == COL_PRESENTE
    )


def test_registro_valorizable_requiere_listado():
    listado = {("1.PAVIMENTOS", "1.01"): {"vlr_unitario": 1000}}
    assert registro_valorizable(_reg(), listado) is True
    assert registro_valorizable(_reg(item_numero=""), listado) is False
    assert registro_valorizable(_reg(item_numero="9.99"), listado) is False


def test_particion_exclusiva_cuatro_casos():
    casos = [
        (_reg(acta_rpo_id=50), COL_PRESENTE),
        (_reg(acta_rpo_id=40), COL_ACTA_ANTERIOR),
        (_reg(acta_rpo_id=40, nivel3_estado="Pendiente"), COL_PEND_INTERV),
        (_reg(acta_rpo_id=40, nivel3_estado="Rechazado"), COL_RECH_INTERV),
    ]
    seen = set()
    for r, expected in casos:
        col = clasificar_columna_gerencia(
            r,
            presente_id=50,
            ids_anteriores={40},
            campo_max="nivel3_estado",
            niveles_activos=[1, 2, 3],
        )
        assert col == expected
        seen.add(col)
    assert seen == {COL_ACTA_ANTERIOR, COL_PRESENTE, COL_PEND_INTERV, COL_RECH_INTERV}
