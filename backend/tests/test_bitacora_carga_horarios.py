"""Carga masiva matricial de horarios: plan, HE y roles."""
from datetime import date

from bitacora_carga_horarios import (
    aplicar_cambios_en_asistencia,
    clave_empresa,
    parse_hhmm,
    planificar_carga,
    rango_fechas,
    require_desarrollador_carga,
)
from bitacora_horario import horario_default


PERSONA = {
    "id": 11,
    "nombre": "Ana Pérez",
    "tipo_documento": "CC",
    "numero_documento": "123",
    "cargo_aspira": "Oficial",
    "empresa_nombre": "Consorcio Norte",
    "empresa_subcontratista_id": None,
    "estado": "activo",
}


def _plan(celdas, diarios=None, hoy=None):
    return planificar_carga(
        colaboradores=[PERSONA],
        diarios_por_fecha=diarios or {},
        celdas=celdas,
        fechas=["2026-11-10", "2026-11-11"],
        horario_contrato=horario_default(),
        hoy=hoy or date(2026, 12, 1),
    )


def test_rango_y_parse_hora():
    assert rango_fechas("2026-11-10", "2026-11-12") == [
        "2026-11-10", "2026-11-11", "2026-11-12",
    ]
    assert parse_hhmm("730") == "07:30"
    assert parse_hhmm("7:05") == "07:05"
    assert clave_empresa("  Consorcio  Norte ") == "consorcio norte"


def test_celda_nueva_sin_extra_se_puede_aplicar():
    plan = _plan([{
        "rrhh_trabajador_id": 11,
        "fecha": "2026-11-10",
        "hora_ingreso": "07:30",
        "hora_salida": "16:30",
        "tramo": "Tramo 1",
    }])
    assert plan["puede_aplicar"] is True
    assert plan["dias_crear"] == 1
    assert plan["filas_personal"] == 1
    assert plan["cambios"][0]["accion"] == "crear"


def test_extra_sin_justificacion_queda_pendiente():
    plan = _plan([{
        "rrhh_trabajador_id": 11,
        "fecha": "2026-11-10",
        "hora_ingreso": "07:30",
        "hora_salida": "18:30",
        "tramo": "Tramo 1",
    }])
    assert plan["puede_aplicar"] is False
    assert plan["pendientes"][0]["motivo"] == "justificacion"
    assert plan["pendientes"][0]["horas_extra"] == 2.0


def test_extra_con_justificacion_clasifica_diurna():
    plan = _plan([{
        "rrhh_trabajador_id": 11,
        "fecha": "2026-11-10",
        "hora_ingreso": "07:30",
        "hora_salida": "18:30",
        "tramo": "Tramo 1",
        "justificacion_horas_extra": "Vaciado de placa",
    }])
    assert plan["puede_aplicar"] is True
    assert plan["horas_extra"]["extra_diurna"] == 2.0
    assert plan["horas_extra"]["tiempo_extra"] == 2.0


def test_novedad_bloquea_la_celda():
    diarios = {
        "2026-11-10": {
            "id": 5,
            "fecha": "2026-11-10",
            "estado": "cerrado",
            "asistencia_colaboradores": [],
            "novedades_personal": [{
                "rrhh_trabajador_id": 11,
                "nombre": "Ana Pérez",
                "tipo": "vacaciones",
            }],
        }
    }
    plan = _plan([{
        "rrhh_trabajador_id": 11,
        "fecha": "2026-11-10",
        "hora_ingreso": "07:30",
        "hora_salida": "16:30",
        "tramo": "Tramo 1",
    }], diarios=diarios)
    assert plan["puede_aplicar"] is False
    assert plan["conflictos"][0]["tipo"] == "vacaciones"
    confirmado = planificar_carga(
        colaboradores=[PERSONA],
        diarios_por_fecha=diarios,
        celdas=[{
            "rrhh_trabajador_id": 11,
            "fecha": "2026-11-10",
            "hora_ingreso": "07:30",
            "hora_salida": "16:30",
            "tramo": "Tramo 1",
        }],
        fechas=["2026-11-10", "2026-11-11"],
        horario_contrato=horario_default(),
        hoy=date(2026, 12, 1),
        confirmar_conflictos=True,
    )
    assert confirmado["puede_aplicar"] is True
    assert confirmado["cambios"][0]["nuevo"]["hora_ingreso"] == "07:30"


def test_modificar_existente_y_dia_bloqueado():
    diarios = {
        "2026-11-10": {
            "id": 8,
            "fecha": "2026-11-10",
            "estado": "cerrado",
            "asistencia_colaboradores": [{
                "rrhh_trabajador_id": 11,
                "nombre": "Ana Pérez",
                "hora_ingreso": "07:30",
                "hora_salida": "16:30",
                "tramo": "Tramo 1",
                "cargo": "Oficial",
                "estado": "activo",
            }],
            "novedades_personal": [],
            "personal": [{"cargo": "Oficial", "cantidad": 1}],
        }
    }
    plan = _plan([{
        "rrhh_trabajador_id": 11,
        "fecha": "2026-11-10",
        "hora_ingreso": "07:30",
        "hora_salida": "17:30",
        "tramo": "Tramo 1",
        "justificacion_horas_extra": "Cierre de frente",
    }], diarios=diarios)
    assert plan["puede_aplicar"] is True
    assert plan["dias_modificar"] == 1
    assert plan["dias_bloqueados"] == ["2026-11-10"]
    assert plan["cambios"][0]["anterior"]["hora_salida"] == "16:30"
    assert plan["cambios"][0]["nuevo"]["hora_salida"] == "17:30"


def test_celda_vacia_quita_reporte_existente():
    diarios = {
        "2026-11-10": {
            "id": 8,
            "fecha": "2026-11-10",
            "estado": "abierto",
            "asistencia_colaboradores": [{
                "rrhh_trabajador_id": 11,
                "nombre": "Ana Pérez",
                "hora_ingreso": "07:30",
                "hora_salida": "16:30",
                "tramo": "Tramo 1",
                "cargo": "Oficial",
                "estado": "activo",
            }],
            "novedades_personal": [],
        }
    }
    plan = _plan([], diarios=diarios)
    assert plan["cambios"][0]["accion"] == "quitar"
    nueva = aplicar_cambios_en_asistencia(
        diarios["2026-11-10"]["asistencia_colaboradores"],
        plan["cambios"],
        horario=horario_default(),
        fecha="2026-11-10",
    )
    assert nueva == []


def test_aplicar_conserva_otro_personal_del_dia():
    asistencia = [
        {
            "rrhh_trabajador_id": 99,
            "nombre": "Luis Gómez",
            "hora_ingreso": "07:30",
            "hora_salida": "16:30",
            "tramo": "Tramo 2",
            "cargo": "Ayudante",
            "estado": "activo",
        },
        {
            "rrhh_trabajador_id": 11,
            "nombre": "Ana Pérez",
            "hora_ingreso": "07:30",
            "hora_salida": "16:30",
            "tramo": "Tramo 1",
            "cargo": "Oficial",
            "estado": "activo",
        },
    ]
    cambios = [{
        "accion": "modificar",
        "rrhh_trabajador_id": 11,
        "nombre": "Ana Pérez",
        "fecha": "2026-11-10",
        "nuevo": {
            "hora_ingreso": "07:00",
            "hora_salida": "16:30",
            "tramo": "Tramo 1",
            "justificacion_horas_extra": "",
        },
        "colaborador": PERSONA,
        "calculo": {"horas_extra": 0},
    }]
    out = aplicar_cambios_en_asistencia(
        asistencia, cambios, horario=horario_default(), fecha="2026-11-10",
    )
    ids = sorted(r["rrhh_trabajador_id"] for r in out)
    assert ids == [11, 99]
    ana = next(r for r in out if r["rrhh_trabajador_id"] == 11)
    assert ana["hora_ingreso"] == "07:00"
    luis = next(r for r in out if r["rrhh_trabajador_id"] == 99)
    assert luis["hora_salida"] == "16:30"


def test_solo_desarrollador():
    try:
        require_desarrollador_carga({"cargo_nombre": "Residente", "rol_nombre": "Residente"})
        assert False, "debía rechazar"
    except PermissionError as exc:
        assert "Desarrollador" in str(exc)
    require_desarrollador_carga({"cargo_nombre": "Desarrollador"})


def test_domingo_todo_el_tiempo_es_extra():
    # 2026-11-15 es domingo.
    plan = planificar_carga(
        colaboradores=[PERSONA],
        diarios_por_fecha={},
        celdas=[{
            "rrhh_trabajador_id": 11,
            "fecha": "2026-11-15",
            "hora_ingreso": "07:30",
            "hora_salida": "12:00",
            "tramo": "Tramo 1",
            "justificacion_horas_extra": "Jornada dominical",
        }],
        fechas=["2026-11-15"],
        horario_contrato=horario_default(),
        hoy=date(2026, 12, 1),
    )
    assert plan["puede_aplicar"] is True
    he = plan["horas_extra"]
    assert he["tiempo_extra"] > 0
    assert round(he["extra_festiva_diurna"] + he["extra_festiva_nocturna"], 2) == he["tiempo_extra"]
