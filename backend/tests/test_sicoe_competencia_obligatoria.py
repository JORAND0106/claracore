"""Competencia obligatoria en registros SicoeObra con ítem."""
from __future__ import annotations

import unittest

from sicoe_competencia_obligatoria import (
    MSG_COMPETENCIA_AL_ASIGNAR,
    MSG_COMPETENCIA_OBLIGATORIA,
    MSG_COMPETENCIA_PARA_VALIDAR,
    sicoe_competencia_limpia,
    sicoe_competencia_ok,
    sicoe_merged_competencia_item,
    sicoe_registro_tiene_item,
    sicoe_requiere_competencia,
    sicoe_resolver_competencia,
)


class TestSicoeCompetenciaObligatoria(unittest.TestCase):
    def test_limpia_blank_y_whitespace(self):
        self.assertIsNone(sicoe_competencia_limpia(None))
        self.assertIsNone(sicoe_competencia_limpia(""))
        self.assertIsNone(sicoe_competencia_limpia("   "))
        self.assertEqual(sicoe_competencia_limpia("  IDU  "), "IDU")

    def test_tiene_item(self):
        self.assertFalse(sicoe_registro_tiene_item(None))
        self.assertFalse(sicoe_registro_tiene_item({}))
        self.assertFalse(sicoe_registro_tiene_item({"item_numero": "  "}))
        self.assertTrue(sicoe_registro_tiene_item({"item_numero": "1.01"}))

    def test_requiere_y_ok(self):
        self.assertFalse(sicoe_requiere_competencia({"item_numero": None}))
        self.assertTrue(sicoe_requiere_competencia({"item_numero": "1.01"}))
        self.assertFalse(sicoe_competencia_ok({"item_numero": "1.01"}))
        self.assertTrue(sicoe_competencia_ok({"item_numero": "1.01", "competencia": "IDU"}))

    def test_resolver_y_merge(self):
        self.assertEqual(sicoe_resolver_competencia(None, "  ", "IDU", "EAB"), "IDU")
        merged = sicoe_merged_competencia_item(
            {"item_numero": "1.01", "competencia": "IDU"},
            {"competencia": ""},
        )
        self.assertEqual(merged["item_numero"], "1.01")
        self.assertEqual(merged["competencia"], "")
        merged2 = sicoe_merged_competencia_item(
            {"item_numero": None, "competencia": None},
            {"item_numero": "2.02", "competencia": "ETB"},
        )
        self.assertEqual(merged2, {"item_numero": "2.02", "competencia": "ETB"})

    def test_mensajes_presentes(self):
        self.assertIn("obligatoria", MSG_COMPETENCIA_OBLIGATORIA.lower())
        self.assertIn("asignar", MSG_COMPETENCIA_AL_ASIGNAR.lower())
        self.assertIn("validar", MSG_COMPETENCIA_PARA_VALIDAR.lower())


if __name__ == "__main__":
    unittest.main()
