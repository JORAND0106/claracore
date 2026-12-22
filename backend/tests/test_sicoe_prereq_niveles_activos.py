"""Validación SicoeObra: prerrequisito solo de niveles activos."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sicoe_prereq_niveles import (  # noqa: E402
    nivel_previo_activo,
    prereq_nivel_activo,
    registro_cumple_prereq_validar,
)


def test_n2_sin_prereq_si_n1_inactivo():
    assert prereq_nivel_activo("nivel2_estado", [2, 3]) is None
    assert registro_cumple_prereq_validar(
        {"nivel1_estado": "No Revisado", "nivel2_estado": "No Revisado"},
        2,
        [2, 3],
    )


def test_n2_exige_n1_si_ambos_activos():
    assert prereq_nivel_activo("nivel2_estado", [1, 2, 3]) == ("nivel1_estado", "Aprobado")
    assert not registro_cumple_prereq_validar({"nivel1_estado": "Pendiente"}, 2, [1, 2, 3])
    assert registro_cumple_prereq_validar({"nivel1_estado": "Aprobado"}, 2, [1, 2, 3])


def test_n3_salta_n2_inactivo_y_usa_n1():
    assert prereq_nivel_activo("nivel3_estado", [1, 3]) == ("nivel1_estado", "Aprobado")
    assert registro_cumple_prereq_validar(
        {"nivel1_estado": "Aprobado", "nivel2_estado": "Pendiente"}, 3, [1, 3]
    )
    assert not registro_cumple_prereq_validar(
        {"nivel1_estado": "No Revisado", "nivel2_estado": "Aprobado"}, 3, [1, 3]
    )


def test_n3_sin_prereq_si_es_primer_activo():
    assert prereq_nivel_activo("nivel3_estado", [3]) is None
    assert registro_cumple_prereq_validar(
        {"nivel1_estado": None, "nivel2_estado": None}, 3, [3]
    )


def test_pendiente_n1_no_bloquea_n2_si_n1_inactivo():
    assert registro_cumple_prereq_validar({"nivel1_estado": "Pendiente"}, 2, [2, 3])
    assert nivel_previo_activo(2, [2, 3]) is None
    assert nivel_previo_activo(3, [2, 3]) == 2
