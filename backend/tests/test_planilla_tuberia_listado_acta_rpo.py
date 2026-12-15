"""Listado de planillas: actas RPO desde registros de reportes vigentes."""
from __future__ import annotations

import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]


class _NotFilter:
    """Emula PostgREST: ``query.not_.is_(col, "null")`` (``not_`` es propiedad)."""

    def __init__(self, query):
        self._q = query

    def is_(self, col, val):
        if val == "null":
            self._q.rows = [r for r in self._q.rows if r.get(col) is not None]
        return self._q


class _Q:
    def __init__(self, rows):
        self.rows = list(rows)
        self._filters = []

    def select(self, *_a, **_k):
        return self

    def eq(self, col, val):
        self._filters.append(("eq", col, val))
        return self

    def in_(self, col, vals):
        self._filters.append(("in", col, set(vals)))
        return self

    @property
    def not_(self):
        return _NotFilter(self)

    def execute(self):
        rows = self.rows
        for kind, col, val in self._filters:
            if kind == "eq":
                rows = [r for r in rows if r.get(col) == val]
            elif kind == "in":
                rows = [r for r in rows if r.get(col) in val]
        return MagicMock(data=rows)


class _SB:
    def __init__(self, store):
        self.store = store

    def table(self, name):
        return _Q(self.store.get(name, []))


class TestListadoActasRpo(unittest.TestCase):
    def test_helper_y_listar_exponen_actas_rpo(self):
        src = (ROOT / "topografia_planilla_tuberia_routes.py").read_text(encoding="utf-8")
        self.assertIn("def _actas_rpo_por_reporte_ids", src)
        self.assertIn('item["actas_rpo"]', src)
        so = src.split("def _actas_rpo_por_reporte_ids", 1)[1].split("\ndef ", 1)[0]
        self.assertIn('supabase.table("so_registros")', so)
        self.assertIn("acta_rpo_id", so)
        self.assertIn('supabase.table("actas")', so)
        self.assertIn("numero_rpo", so)

    def test_actas_por_reporte_todas_sin_inventar(self):
        """Varias actas en un reporte → todas; sin acta → vacío."""
        from tests.test_planilla_tuberia_validacion import _load_routes_with_stubs

        mod = _load_routes_with_stubs()
        store = {
            "so_registros": [
                {"reporte_id": 9, "acta_rpo_id": 100, "contrato_id": 1},
                {"reporte_id": 9, "acta_rpo_id": 101, "contrato_id": 1},
                {"reporte_id": 9, "acta_rpo_id": None, "contrato_id": 1},
                {"reporte_id": 3, "acta_rpo_id": 100, "contrato_id": 1},
                {"reporte_id": 7, "acta_rpo_id": None, "contrato_id": 1},
            ],
            "actas": [
                {"id": 100, "numero_rpo": 63},
                {"id": 101, "numero_rpo": 64},
            ],
        }

        with patch.object(mod, "supabase", _SB(store)):
            out = mod._actas_rpo_por_reporte_ids(1, [9, 3, 7])

        self.assertEqual([a["numero_rpo"] for a in out[9]], [63, 64])
        self.assertEqual([a["numero_rpo"] for a in out[3]], [63])
        self.assertNotIn(7, out)

    def test_nombre_archivo_incluye_reporte(self):
        from topografia_planilla_tuberia import nombre_archivo_planilla_tuberia

        self.assertEqual(
            nombre_archivo_planilla_tuberia(
                [{"numero_reporte": 128}], extension="xlsx"
            ),
            "planilla_tuberia_reporte_128.xlsx",
        )
        self.assertEqual(
            nombre_archivo_planilla_tuberia([], extension="pdf"),
            "planilla_tuberia.pdf",
        )


if __name__ == "__main__":
    unittest.main()
