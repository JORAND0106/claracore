"""Planilla aprobada: topografía bloqueada; precios y reportes habilitados."""
from __future__ import annotations

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class TestPlanillaAprobadaPreciosReportes(unittest.TestCase):
    def test_bloqueo_topo_usa_sello_completo(self):
        src = (ROOT / "topografia_planilla_tuberia_routes.py").read_text(encoding="utf-8")
        bloque = src.split("def _assert_editable", 1)[1].split("\ndef ", 1)[0]
        self.assertIn("_planilla_tuberia_sellada", bloque)
        self.assertNotIn('("cerrado", "validado")', bloque)

    def test_items_cobro_no_toca_snapshot_ni_cartera(self):
        src = (ROOT / "topografia_planilla_tuberia_routes.py").read_text(encoding="utf-8")
        self.assertIn("/items-cobro", src)
        cuerpo = src.split("def guardar_items_cobro(", 1)[1].split("\ndef ", 1)[0]
        self.assertIn("_usuario_puede_asignar_item", cuerpo)
        self.assertIn("sicoe_items_por_linea", cuerpo)
        self.assertIn("ASIGNAR_ITEMS", cuerpo)
        self.assertIn("fecha_hora_colombia", cuerpo)
        self.assertNotIn("calculo_snapshot\":", cuerpo)
        self.assertNotIn("_assert_editable", cuerpo)
        self.assertNotIn("_sincronizar_so_registros_desde_calc", cuerpo)
        self.assertNotIn("topo_planilla_tuberia_filas", cuerpo)

    def test_crear_y_asociar_usan_snapshot_si_aprobada(self):
        src = (ROOT / "topografia_planilla_tuberia_routes.py").read_text(encoding="utf-8")
        crear = src.split("def crear_reporte_sicoe_desde_planilla(", 1)[1].split("\ndef ", 1)[0]
        asociar = src.split("def asociar_reporte_sicoe_existente(", 1)[1].split("\ndef ", 1)[0]
        self.assertIn("_calculo_para_vinculo_reporte", crear)
        self.assertIn("_calculo_para_vinculo_reporte", asociar)
        self.assertNotIn("_assert_editable", crear)
        self.assertNotIn("_assert_editable", asociar)
        self.assertIn("fecha_hora_colombia", crear)
        self.assertIn("fecha_hora_colombia", asociar)
        self.assertIn("_registro_intocable", asociar)
        self.assertIn("_registro_sellado_sync", asociar)

    def test_hora_colombia_sin_fracciones(self):
        src = (ROOT / "topografia_planilla_tuberia_routes.py").read_text(encoding="utf-8")
        bloque = src.split("def _fecha_hora_colombia", 1)[1].split("\ndef ", 1)[0]
        self.assertIn("America/Bogota", bloque)
        self.assertIn('%Y-%m-%d %H:%M:%S', bloque)
        self.assertNotIn("%f", bloque)


if __name__ == "__main__":
    unittest.main()
