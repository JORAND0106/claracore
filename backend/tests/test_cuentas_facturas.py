"""Cuentas y Facturas: visibilidad, checklist, aprobación y PDF. Sin base real."""
from __future__ import annotations

import io
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace

import fitz
from openpyxl import load_workbook

import cuentas_facturas_calc as calc
import cuentas_facturas_permissions as perm
import cuentas_facturas_service as svc
import cuentas_facturas_xml as xml
from cuentas_facturas_export import FORMATO, build_excel


class FakeSb:
    def __init__(self):
        self.tables = defaultdict(list)

    def alloc(self):
        ids = [int(r["id"]) for rows in self.tables.values() for r in rows if r.get("id") is not None]
        return (max(ids) if ids else 0) + 1

    def table(self, name):
        return FakeQuery(self, name)


class FakeQuery:
    def __init__(self, sb, name):
        self.sb = sb
        self.name = name
        self._op = "select"
        self._filters = []
        self._payload = None

    def select(self, *_a, **_k):
        self._op = "select"
        return self

    def insert(self, row):
        self._op = "insert"
        self._payload = dict(row)
        return self

    def update(self, row):
        self._op = "update"
        self._payload = dict(row)
        return self

    def delete(self):
        self._op = "delete"
        return self

    def eq(self, key, value):
        self._filters.append(("eq", key, value))
        return self

    def in_(self, key, values):
        self._filters.append(("in", key, list(values)))
        return self

    def limit(self, *_a, **_k):
        return self

    def execute(self):
        rows = self.sb.tables[self.name]
        if self._op == "insert":
            row = dict(self._payload)
            row.setdefault("id", self.sb.alloc())
            self.sb.tables[self.name].append(row)
            return SimpleNamespace(data=[dict(row)])
        matched = [r for r in rows if self._match(r)]
        if self._op == "select":
            return SimpleNamespace(data=[dict(r) for r in matched])
        if self._op == "update":
            for row in matched:
                row.update(self._payload)
            return SimpleNamespace(data=[dict(r) for r in matched])
        if self._op == "delete":
            self.sb.tables[self.name] = [r for r in rows if r not in matched]
            return SimpleNamespace(data=[])
        return SimpleNamespace(data=[])

    def _match(self, row):
        for op, key, value in self._filters:
            actual = row.get(key)
            if op == "eq" and actual != value:
                return False
            if op == "in" and actual not in value:
                return False
        return True


class Memoria:
    def __init__(self):
        self.blobs = {}
        self.guardados = 0

    def save(self, contrato_id, radicado_id, kind, data, mime, nombre):
        self.guardados += 1
        path = f"{contrato_id}/{radicado_id}/{kind}/{len(self.blobs)}"
        self.blobs[path] = data
        return path

    def save_staging(self, contrato_id, user_id, data, mime, nombre):
        path = f"cuentas-facturas/{int(contrato_id)}/staging/{int(user_id)}/{len(self.blobs)}_{nombre}"
        self.blobs[path] = data
        return path

    def exists(self, path):
        return path in self.blobs

    def read(self, path):
        return self.blobs[path]


def _marca(**flags):
    base = {a: False for a in ("ver", "crear", "editar", "validar", "eliminar", "exportar")}
    base.update(flags)
    base["funcion_nombre"] = "Cuentas y Facturas"
    base["contrato_id"] = 1
    return base


def _user(uid, nombre, cargo, rol="Residente", **flags):
    return {
        "sub": str(uid),
        "nombre": nombre,
        "cargo_nombre": cargo,
        "rol_nombre": rol,
        "permisos": [_marca(**flags)] if flags else [],
    }


LUIS = _user(3, "Luis Pérez", "Residente", ver=True, crear=True, editar=True, eliminar=True)
VAL = _user(5, "Nora Valida", "Residente", ver=True, validar=True)
MARTA = _user(4, "Marta Gerencia", " Administradór ", "Contratista Gerencial", ver=True)
SOLO_ROL = _user(12, "Rol Sin Cargo", "Residente", "Administrador", ver=True)
DEV = _user(7, "Ana Dev", "Desarrollador", "Desarrollador")


def _semilla():
    sb = FakeSb()
    sb.table("contratos").insert({
        "id": 1, "numero": "IDU-1551", "contratista": "Obra SAS", "nit": "900111222", "logo_contratista": "",
    }).execute()
    sb.table("cargos").insert({"id": 10, "nombre": "Administrador"}).execute()
    sb.table("cargos").insert({"id": 11, "nombre": "Residente"}).execute()
    sb.table("usuarios").insert({
        "id": 3, "nombre": "Luis Pérez", "email": "luis@obra.co", "cargo_id": 11, "contrato_id": 1,
    }).execute()
    sb.table("usuarios").insert({
        "id": 4, "nombre": "Marta Gerencia", "email": "marta@obra.co", "cargo_id": 10, "contrato_id": 1,
    }).execute()
    sb.table("usuarios").insert({
        "id": 5, "nombre": "Nora Valida", "email": "nora@obra.co", "cargo_id": 11, "contrato_id": 1,
    }).execute()
    sb.table("usuarios").insert({
        "id": 12, "nombre": "Rol Sin Cargo", "email": "rol@obra.co", "cargo_id": 11, "contrato_id": 1,
    }).execute()
    return sb


def _archivo(nombre="cuenta.pdf", mime="application/pdf", data=b"%PDF-cuenta"):
    return (data, mime, nombre)


def _tipo(sb):
    return svc.guardar_tipo(sb, LUIS, 1, {
        "nombre": "Cuenta de cobro",
        "anexos": [
            {"nombre": "RUT", "obligatorio": True, "vigencia_dias": 30},
            {"nombre": "Soporte", "obligatorio": True, "vigencia_dias": None},
            {"nombre": "Foto", "obligatorio": False, "vigencia_dias": None},
        ],
    })


def _campos(**extra):
    base = {
        "tipo_id": 1,
        "fecha_documento": "2026-12-01",
        "numero_documento": "CC-10",
        "tercero_documento": "900.555.666-7",
        "tercero_razon_social": "Ferretería El Punto",
        "descripcion": "Cuenta de cobro de obra",
        "observaciones": "",
        "valor_bruto": 100000,
        "iva": 19000,
        "retenciones": 0,
        "impuesto_consumo": 0,
        "otros_deducibles": 0,
        "fecha_limite_pago": "2026-12-20",
    }
    base.update(extra)
    return base


def _anexos(tipo):
    ids = {a["nombre"]: a["id"] for a in svc.listar_tipos(FakeSb(), LUIS, 1)} if False else None
    return ids


def test_reglas_de_visibilidad_y_alerta():
    hoy = date(2026, 12, 5)
    assert calc.alerta_pago("2026-12-04", "radicado", hoy) == "vencida"
    assert calc.alerta_pago("2026-12-07", "validado", hoy) == "proxima"
    assert calc.alerta_pago("2026-12-04", "aprobado", hoy) is None
    assert calc.alerta_pago("2026-12-20", "radicado", hoy) is None
    doc = {"estado": "validado", "radicado_por": 3, "destinatarios": [4], "validado_por": 5}
    assert calc.visible(doc, uid=3, desarrollador=False, cargo_admin=False, puede_validar=False, consulta=False) is False
    assert calc.visible(doc, uid=4, desarrollador=False, cargo_admin=True, puede_validar=False, consulta=False) is True
    assert calc.visible(doc, uid=5, desarrollador=False, cargo_admin=False, puede_validar=True, consulta=False) is False
    assert calc.visible(doc, uid=5, desarrollador=False, cargo_admin=False, puede_validar=True, consulta=True) is True
    propio = {"estado": "devuelto", "radicado_por": 3, "destinatarios": []}
    assert calc.visible(propio, uid=3, desarrollador=False, cargo_admin=False, puede_validar=False, consulta=False) is True
    assert calc.visible(propio, uid=9, desarrollador=False, cargo_admin=False, puede_validar=False, consulta=True) is False
    assert calc.puede_aprobar(doc, uid=4, desarrollador=False, cargo_admin=True) is True
    assert calc.puede_aprobar(doc, uid=12, desarrollador=False, cargo_admin=False) is False
    assert perm.tiene_permiso_cuentas_facturas(MARTA, "ver", 1) is True
    assert perm.tiene_permiso_cuentas_facturas(MARTA, "validar", 1) is False
    assert perm.tiene_permiso_cuentas_facturas(SOLO_ROL, "validar", 1) is False
    assert perm.tiene_permiso_cuentas_facturas(DEV, "eliminar", 1) is True
    assert perm.acceso_cuentas_facturas(
        {"rol_nombre": "Administrador", "cargo_nombre": "Residente", "permisos": []}, 1,
    )["puedeEntrar"] is False


def test_xml_lee_datos_exactos():
    cuerpo = """<?xml version="1.0"?>
    <Invoice xmlns:cbc="urn:cbc" xmlns:cac="urn:cac">
      <cbc:ID>FV-100</cbc:ID>
      <cbc:IssueDate>2026-12-01</cbc:IssueDate>
      <cac:AccountingSupplierParty>
        <cac:Party>
          <cac:PartyTaxScheme>
            <cbc:RegistrationName>Ferretería El Punto</cbc:RegistrationName>
            <cbc:CompanyID>9005556667</cbc:CompanyID>
          </cac:PartyTaxScheme>
        </cac:Party>
      </cac:AccountingSupplierParty>
      <cac:LegalMonetaryTotal>
        <cbc:LineExtensionAmount>100000</cbc:LineExtensionAmount>
        <cbc:PayableAmount>119000</cbc:PayableAmount>
      </cac:LegalMonetaryTotal>
      <cac:TaxTotal><cbc:TaxAmount>19000</cbc:TaxAmount></cac:TaxTotal>
      <cac:PaymentMeans><cbc:PaymentDueDate>2026-12-20</cbc:PaymentDueDate></cac:PaymentMeans>
      <cac:InvoiceLine><cac:Item><cbc:Description>Tornillos</cbc:Description></cac:Item></cac:InvoiceLine>
    </Invoice>""".encode()
    lectura = xml.leer_factura_xml(cuerpo)
    assert lectura["ok"] is True
    assert lectura["sugerencias"]["numero_documento"] == "FV-100"
    assert lectura["sugerencias"]["valor_bruto"] == 100000
    assert lectura["sugerencias"]["iva"] == 19000
    assert lectura["sugerencias"]["total_leido"] == 119000
    assert "Tornillos" in lectura["sugerencias"]["descripcion"]


def _ids_anexo(sb):
    tipo = svc.listar_tipos(sb, LUIS, 1)[0]
    return {a["nombre"]: int(a["id"]) for a in tipo["anexos"]}, int(tipo["id"])


def test_flujo_radicar_validar_aprobar_y_aislar():
    sb = _semilla()
    mem = Memoria()
    _tipo(sb)
    ids, tipo_id = _ids_anexo(sb)
    try:
        svc.crear(sb, LUIS, 1, _campos(tipo_id=tipo_id), _archivo(), {ids["Soporte"]: _archivo("s.pdf")}, storage=mem)
        raise AssertionError("radicó sin el anexo obligatorio")
    except ValueError as exc:
        assert "RUT" in str(exc)

    det = svc.crear(
        sb, LUIS, 1, _campos(tipo_id=tipo_id, fecha_limite_pago=(date.today() + timedelta(days=1)).isoformat()),
        _archivo(),
        {ids["RUT"]: _archivo("rut.pdf"), ids["Soporte"]: _archivo("soporte.pdf")},
        storage=mem,
    )
    doc = det["documento"]
    assert doc["consecutivo"] == 1
    assert doc["valor_neto"] == 119000
    assert doc["estado"] == "radicado"
    assert doc["alerta_pago"] == "proxima"
    assert {a["nombre"] for a in doc["anexos"]} == {"RUT", "Soporte"}

    otra = svc.crear(
        sb, LUIS, 1, _campos(tipo_id=tipo_id, numero_documento="CC-10"),
        _archivo(),
        {ids["RUT"]: _archivo("rut.pdf"), ids["Soporte"]: _archivo("soporte.pdf")},
        storage=mem,
    )
    assert otra["alerta_duplicado"]["radicado"] == 1
    assert otra["documento"]["consecutivo"] == 2

    luis = svc.listar(sb, LUIS, 1, {"consulta": False})
    assert {r["consecutivo"] for r in luis["radicados"]} == {1, 2}
    ajeno = svc.listar(sb, VAL, 1, {"consulta": False})
    assert {r["consecutivo"] for r in ajeno["radicados"]} == {1, 2}
    try:
        svc.obtener(sb, SOLO_ROL, 1, doc["id"])
        raise AssertionError("un rol Administrador vio el documento")
    except ValueError:
        pass

    try:
        svc.aprobar(sb, SOLO_ROL, 1, doc["id"], storage=mem)
        raise AssertionError("aprobó sin el cargo")
    except ValueError as exc:
        assert "no encontrad" in str(exc).lower()

    try:
        svc.validar(sb, VAL, 1, doc["id"], [3])
        raise AssertionError("envió a quien no es administrador")
    except ValueError as exc:
        assert "Administrador" in str(exc)

    det = svc.validar(sb, VAL, 1, doc["id"], [4])
    assert det["documento"]["estado"] == "validado"
    avisos = sb.tables["notificaciones"]
    assert avisos and avisos[0]["destinatario_id"] == 4
    assert avisos[0]["modulo"] == "Cuentas y Facturas"
    pendientes_marta = svc.listar(sb, MARTA, 1, {"consulta": False})
    assert [r["id"] for r in pendientes_marta["radicados"]] == [doc["id"]]
    pendientes_luis = svc.listar(sb, LUIS, 1, {"consulta": False})
    assert doc["id"] not in {r["id"] for r in pendientes_luis["radicados"]}
    consulta_luis = svc.listar(sb, LUIS, 1, {"consulta": True, "estado": "validado"})
    assert {r["id"] for r in consulta_luis["radicados"]} == {doc["id"]}

    det = svc.aprobar(sb, MARTA, 1, doc["id"], storage=mem)
    assert det["documento"]["estado"] == "aprobado"
    data, mime, _nombre = svc.autorizacion(sb, MARTA, 1, doc["id"], storage=mem)
    assert mime == "application/pdf"
    texto = "\n".join(pagina.get_text() for pagina in fitz.open(stream=data, filetype="pdf"))
    assert "PAGO" in texto.upper()
    assert "119" in texto or "119.000" in texto or "$" in texto
    assert "PESOS" in texto
    assert FORMATO["codigo"] in texto or "CC-CF-001" in texto

    libro = load_workbook(io.BytesIO(svc.exportar(sb, _user(5, "Nora", "Residente", ver=True, validar=True, exportar=True), 1, {})))
    hoja = libro.active
    assert hoja.sheet_view.showGridLines is False
    assert "AUTORIZACIÓN" in str(hoja.cell(1, 1).value).upper() or "AUTORIZACION" in str(hoja.cell(1, 1).value).upper()

    dev = svc.listar(sb, DEV, 1, {"consulta": True})
    assert len(dev["radicados"]) == 2
    assert all(t["cantidad"] >= 0 for t in dev["tarjetas"])
    por_estado = {t["estado"]: t for t in dev["tarjetas"]}
    assert por_estado["aprobado"]["cantidad"] == 1
    assert por_estado["aprobado"]["valor"] == 119000
    assert por_estado["radicado"]["cantidad"] == 1
    assert por_estado["radicado"]["valor"] == 119000


def test_devolucion_conserva_historial_y_ficha_vigente():
    sb = _semilla()
    mem = Memoria()
    _tipo(sb)
    ids, tipo_id = _ids_anexo(sb)
    det = svc.crear(
        sb, LUIS, 1, _campos(tipo_id=tipo_id, numero_documento="CC-20", fecha_limite_pago="2026-01-01"),
        _archivo(),
        {ids["RUT"]: _archivo("rut.pdf"), ids["Soporte"]: _archivo("soporte.pdf")},
        storage=mem,
    )
    rid = det["documento"]["id"]
    det = svc.devolver(sb, VAL, 1, rid, "Falta el soporte legible")
    assert det["documento"]["estado"] == "devuelto"
    assert det["documento"]["historial"]
    luis = svc.listar(sb, LUIS, 1, {"consulta": False})
    assert rid in {r["id"] for r in luis["radicados"]}
    try:
        svc.devolver(sb, VAL, 1, rid, "  ")
        raise AssertionError("devolvió sin observación")
    except ValueError as exc:
        assert "observación" in str(exc).lower()

    ficha = svc.ficha(sb, LUIS, 1, "9005556667", tipo_id)
    estados = {a["nombre"]: a["estado"] for a in ficha["anexos"]}
    assert estados["RUT"] == "cargado"
    assert estados["Soporte"] == "cargado"
    reusado = svc.crear(
        sb, LUIS, 1, _campos(tipo_id=tipo_id, numero_documento="CC-21"),
        _archivo(),
        {},
        storage=mem,
    )
    assert {a["nombre"] for a in reusado["documento"]["anexos"]} == {"RUT", "Soporte"}

    for fila in sb.tables["cuentas_facturas_ficha"]:
        if fila.get("nombre_norm") == "rut":
            fila["cargado_en"] = "2020-01-01T00:00:00+00:00"
    try:
        svc.crear(
            sb, LUIS, 1, _campos(tipo_id=tipo_id, numero_documento="CC-22"),
            _archivo(),
            {ids["Soporte"]: _archivo("soporte.pdf")},
            storage=mem,
        )
        raise AssertionError("aceptó un RUT vencido")
    except ValueError as exc:
        assert "vencido" in str(exc).lower()


def test_terceros_soportes_y_bloqueo_al_aprobar():
    from caja_menor_service import sugerir_terceros

    sb = _semilla()
    mem = Memoria()
    _tipo(sb)
    ids, tipo_id = _ids_anexo(sb)
    det = svc.crear(
        sb, LUIS, 1, _campos(tipo_id=tipo_id, numero_documento="CC-30"),
        _archivo(),
        {ids["RUT"]: _archivo("rut.pdf"), ids["Soporte"]: _archivo("soporte.pdf")},
        storage=mem,
        soportes=[_archivo("extra.pdf")],
    )
    soportes = det["documento"]["soportes"]
    assert len(soportes) == 1
    assert soportes[0]["nombre"] == "extra.pdf"
    assert soportes[0]["cargado_nombre"] == "Luis Pérez"
    assert "blob" not in soportes[0]
    hallados = sugerir_terceros(sb, "punto")
    assert hallados and hallados[0]["razon_social"] == "Ferretería El Punto"
    assert sugerir_terceros(sb, "900555")[0]["documento_norm"] == "9005556667"
    rid = det["documento"]["id"]
    det = svc.agregar_soporte(sb, LUIS, 1, rid, _archivo("otro.png", "image/png", b"png"), storage=mem)
    assert len(det["documento"]["soportes"]) == 2
    try:
        svc.agregar_soporte(sb, LUIS, 1, rid, _archivo("nota.xml", "application/xml", b"<x/>"), storage=mem)
        raise AssertionError("aceptó un XML como soporte")
    except ValueError as exc:
        assert "PNG" in str(exc)
    svc.validar(sb, VAL, 1, rid, [4])
    svc.aprobar(sb, MARTA, 1, rid, storage=mem)
    try:
        svc.agregar_soporte(sb, LUIS, 1, rid, _archivo("tarde.pdf"), storage=mem)
        raise AssertionError("agregó soporte a un aprobado")
    except ValueError as exc:
        assert "aprobado" in str(exc).lower()


def test_eliminar_editar_y_validar_en_bloque():
    sb = _semilla()
    mem = Memoria()
    _tipo(sb)
    ids, tipo_id = _ids_anexo(sb)
    uno = svc.crear(
        sb, LUIS, 1, _campos(tipo_id=tipo_id, numero_documento="CC-40"),
        _archivo(),
        {ids["RUT"]: _archivo("rut.pdf"), ids["Soporte"]: _archivo("soporte.pdf")},
        storage=mem,
    )["documento"]
    dos = svc.crear(
        sb, LUIS, 1, _campos(tipo_id=tipo_id, numero_documento="CC-41"),
        _archivo(),
        {ids["RUT"]: _archivo("rut.pdf"), ids["Soporte"]: _archivo("soporte.pdf")},
        storage=mem,
    )["documento"]
    editado = svc.actualizar(
        sb, LUIS, 1, uno["id"], _campos(tipo_id=tipo_id, numero_documento="CC-40", descripcion="Cuenta corregida"),
        None, {}, storage=mem,
    )
    assert editado["documento"]["descripcion"] == "Cuenta corregida"
    assert editado["documento"]["puede_editar"] is True
    sb.tables["cuentas_facturas_anexo"] = [
        fila for fila in sb.tables["cuentas_facturas_anexo"]
        if not (int(fila.get("radicado_id") or 0) == int(dos["id"]) and fila.get("nombre") == "RUT")
    ]
    bloque = svc.validar_bloque(sb, VAL, 1, [uno["id"], dos["id"]], [4])
    assert [fila["id"] for fila in bloque["validados"]] == [uno["id"]]
    assert bloque["omitidos"][0]["id"] == dos["id"]
    assert "RUT" in bloque["omitidos"][0]["motivo"]
    assert svc.obtener(sb, VAL, 1, uno["id"])["documento"]["estado"] == "validado"
    try:
        svc.eliminar(sb, LUIS, 1, uno["id"])
        raise AssertionError("eliminó un validado")
    except ValueError as exc:
        assert "radicados o devueltos" in str(exc)
    svc.eliminar(sb, DEV, 1, uno["id"])
    try:
        svc.obtener(sb, DEV, 1, uno["id"])
        raise AssertionError("el validado eliminado sigue visible")
    except ValueError:
        pass
    svc.eliminar(sb, LUIS, 1, dos["id"])
    assert dos["id"] not in {fila["id"] for fila in svc.listar(sb, LUIS, 1, {"consulta": True})["radicados"]}


def test_no_importa_contabilidad_y_sql_deja_ver_al_cargo():
    raiz = Path(__file__).resolve().parents[1]
    for nombre in (
        "cuentas_facturas_service.py",
        "cuentas_facturas_routes.py",
        "cuentas_facturas_permissions.py",
        "cuentas_facturas_export.py",
        "cuentas_facturas_calc.py",
        "cuentas_facturas_xml.py",
    ):
        texto = (raiz / nombre).read_text(encoding="utf-8").lower()
        assert "import contabilidad" not in texto
        assert "from contabilidad" not in texto
    sql = (raiz / "migrations/20261205120000_cuentas_facturas.sql").read_text(encoding="utf-8")
    soportes = (raiz / "migrations/20261219120000_cuentas_facturas_soportes.sql").read_text(encoding="utf-8")
    assert "cuentas_facturas_soporte" in soportes
    assert "CTAFAC" in sql
    assert "GRANT SELECT, INSERT, UPDATE, DELETE" in sql
    assert "'administrador'" in sql
    from auditoria_datos import modulo_de_tabla

    assert modulo_de_tabla("cuentas_facturas_radicado") == "Cuentas y Facturas"
    assert modulo_de_tabla("caja_menor_gasto") == "Caja Menor"


def _jpeg_grande():
    from PIL import Image

    imagen = Image.new("RGB", (2800, 1800), (30, 90, 140))
    buf = io.BytesIO()
    imagen.save(buf, format="JPEG", quality=95)
    return buf.getvalue()


def test_guardado_usa_archivos_ya_subidos_y_no_relee():
    sb = _semilla()
    mem = Memoria()
    _tipo(sb)
    ids, tipo_id = _ids_anexo(sb)
    pdf = b"%PDF-1.4 documento de prueba"
    principal = svc.subir_temporal(sb, LUIS, 1, (pdf, "application/pdf", "cuenta.pdf"), storage=mem)
    rut = svc.subir_temporal(sb, LUIS, 1, (pdf, "application/pdf", "rut.pdf"), storage=mem)
    soporte = svc.subir_temporal(sb, LUIS, 1, (pdf, "application/pdf", "soporte.pdf"), storage=mem)
    assert principal["blob"].startswith("cuentas-facturas/1/staging/3/")
    assert mem.read(principal["blob"]) == pdf
    antes = mem.guardados
    lote = svc.crear_lote(sb, LUIS, 1, [{
        "clave": "a",
        "campos": _campos(tipo_id=tipo_id, numero_documento="LT-1"),
        "archivo": principal,
        "anexos": {ids["RUT"]: rut, ids["Soporte"]: soporte},
        "soportes": [],
    }, {
        "clave": "b",
        "campos": _campos(tipo_id=tipo_id, numero_documento="LT-2"),
        "archivo": principal,
        "anexos": {ids["RUT"]: rut, ids["Soporte"]: soporte},
        "soportes": [],
    }], storage=mem)
    assert [fila["ok"] for fila in lote["filas"]] == [True, True]
    assert mem.guardados == antes
    assert lote["filas"][0]["documento"]["consecutivo"] == 1
    assert lote["filas"][1]["documento"]["consecutivo"] == 2
    data, _mime, nombre = svc.archivo(sb, LUIS, 1, lote["filas"][0]["documento"]["id"], storage=mem)
    assert data == pdf
    assert nombre == "cuenta.pdf"

    llamadas = {"n": 0}
    original = svc.leer_soporte

    def espia(*_a, **_k):
        llamadas["n"] += 1
        return original(*_a, **_k)

    svc.leer_soporte = espia
    try:
        svc.crear(
            sb, LUIS, 1, _campos(tipo_id=tipo_id, numero_documento="LT-3"),
            principal, {ids["RUT"]: rut, ids["Soporte"]: soporte}, storage=mem,
        )
    finally:
        svc.leer_soporte = original
    assert llamadas["n"] == 0


def test_imagen_se_reduce_y_pdf_queda_igual():
    grande = _jpeg_grande()
    reducido, mime, nombre = svc.optimizar_imagen(grande, "image/jpeg", "foto.jpg")
    assert mime == "image/jpeg"
    assert nombre.endswith(".jpg")
    assert len(reducido) < len(grande)
    from PIL import Image
    imagen = Image.open(io.BytesIO(reducido))
    assert max(imagen.size) <= 2200
    pdf = b"%PDF-1.4 sin cambios"
    igual, mime_pdf, nombre_pdf = svc.optimizar_imagen(pdf, "application/pdf", "cuenta.pdf")
    assert igual == pdf
    assert mime_pdf == "application/pdf"
    assert nombre_pdf == "cuenta.pdf"
