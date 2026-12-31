from empresas_service import (
    decidir_bienvenida,
    decidir_bienvenida_desarrollador,
    empleador_valido,
    ids_contratos_de_usuario,
    nit_empresa_valido,
    nombre_empresa_valido,
)


def test_ids_usa_adicionales_y_si_no_hay_usa_el_principal():
    assert ids_contratos_de_usuario(3, [3, 4]) == [3, 4]
    assert ids_contratos_de_usuario(3, []) == [3]
    assert ids_contratos_de_usuario(None, []) == []


def test_bienvenida_no_cambia_desarrollador_ni_contrato_sin_empresa():
    contratos = [{"id": 1, "empresa_id": 9}]
    assert decidir_bienvenida(es_desarrollador=True, contratos=contratos)["mostrar"] is False
    assert decidir_bienvenida(es_desarrollador=False, contratos=[{"id": 1, "empresa_id": None}])["mostrar"] is False
    assert decidir_bienvenida(
        es_desarrollador=False,
        contratos=[{"id": 1, "empresa_id": 1}, {"id": 2, "empresa_id": 2}],
    )["mostrar"] is False


def test_desarrollador_sin_empresas_entra_como_hoy():
    assert decidir_bienvenida_desarrollador([])["mostrar"] is False


def test_desarrollador_con_empresas_ve_selector():
    out = decidir_bienvenida_desarrollador([{"id": 1, "nombre": "Concrescol"}])
    assert out["mostrar"] is True
    assert out["modo"] == "desarrollador"


def test_bienvenida_misma_empresa():
    out = decidir_bienvenida(
        es_desarrollador=False,
        contratos=[{"id": 1, "empresa_id": 7}, {"id": 2, "empresa_id": 7}],
    )
    assert out["mostrar"] is True
    assert out["empresa_id"] == 7


def test_nit_empresa_acepta_formato_y_rechaza_incompleto():
    assert nit_empresa_valido("901.253.213-6", obligatorio=True) == "901253213-6"
    assert nit_empresa_valido("", obligatorio=False) is None
    try:
        nit_empresa_valido("901253213", obligatorio=True)
        assert False
    except ValueError:
        pass


def test_validaciones_empresa_y_empleador():
    assert nombre_empresa_valido("  Concrescol ") == "Concrescol"
    assert empleador_valido("Consorcio Mutis", "901.253.213-6") == ("Consorcio Mutis", "901.253.213-6")
    try:
        nombre_empresa_valido("  ")
        assert False
    except ValueError:
        pass
