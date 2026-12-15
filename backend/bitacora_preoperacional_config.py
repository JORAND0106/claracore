"""Configuración editable del preoperacional diario de maquinaria (Bitácora).

Checklist, críticos, umbrales y secciones por tipo. No hardcodear en la lógica
de calificación: leer desde aquí (o override por contrato más adelante).
"""
from __future__ import annotations

from copy import deepcopy
from typing import Any, Dict, List, Optional

# Umbral ponderado del resto (no críticos). Override por contrato vía get_config.
UMBRAL_PONDERADO_DEFAULT = 90.0
MAX_FOTOS_PREOPERACIONAL = 6

# Estados de ítem (valor 0–1). NA no puntúa.
PESOS_ESTADO = {
    "bueno": 1.0,
    "si": 1.0,  # sección A
    "regular": 0.5,
    "malo": 0.0,
    "no": 0.0,  # sección A
    "na": None,
}

CODIGO_FORMATO = "CC-BIT-PRE-001"
TITULO_FORMATO = "Preoperacional diario de maquinaria"
VERSION_FORMATO = "1.0"


def _i(sid: str, label: str, *, critico: bool = False, modo: str = "estados") -> dict:
    """modo: 'estados' (B/R/M/NA) | 'si_no' (sección A)."""
    return {"id": sid, "label": label, "critico": critico, "modo": modo}


# Secciones comunes (A–K). L se filtra por tipo de equipo.
SECCIONES_BASE: List[dict] = [
    {
        "id": "A",
        "titulo": "Estado de salud y aptitud del operador",
        "nota": "Declaración del propio operador: solo sí o no.",
        "items": [
            _i("A01", "Se siente apto físicamente para operar hoy", critico=True, modo="si_no"),
            _i("A02", "Descansó lo suficiente", critico=True, modo="si_no"),
            _i("A03", "Sin consumo de alcohol, sustancias ni medicamentos que afecten la atención", critico=True, modo="si_no"),
            _i("A04", "Elementos de protección personal completos: casco, botas de seguridad, chaleco reflectivo, gafas, guantes y protección auditiva", critico=True, modo="si_no"),
            _i("A05", "Documentos del operador vigentes: licencia, certificación de operación, seguridad social y ARL", critico=True, modo="si_no"),
        ],
    },
    {
        "id": "B",
        "titulo": "Documentos del equipo",
        "items": [
            _i("B01", "Seguro obligatorio o póliza de maquinaria vigente", critico=True),
            _i("B02", "Revisión técnico-mecánica, cuando aplique"),
            _i("B03", "Tarjeta de propiedad o registro del equipo"),
            _i("B04", "Mantenimiento preventivo al día"),
        ],
    },
    {
        "id": "C",
        "titulo": "Exterior y estructura",
        "items": [
            _i("C01", "Carrocería, chasis y estructura sin fisuras ni deformaciones", critico=True),
            _i("C02", "Llantas u orugas: desgaste, presión y tuercas", critico=True),
            _i("C03", "Rodillos, cadenas, zapatas o ruedas guía"),
            _i("C04", "Pasadores, bujes y articulaciones"),
            _i("C05", "Espejos y vidrios"),
            _i("C06", "Escaleras, pasamanos y peldaños"),
            _i("C07", "Limpieza y orden general"),
        ],
    },
    {
        "id": "D",
        "titulo": "Motor y fluidos",
        "items": [
            _i("D01", "Aceite del motor"),
            _i("D02", "Refrigerante y radiador"),
            _i("D03", "Combustible y ausencia de fugas"),
            _i("D04", "Aceite hidráulico, de transmisión y de mando final"),
            _i("D05", "Filtro de aire"),
            _i("D06", "Correas y mangueras"),
            _i("D07", "Batería, bornes y cables"),
            _i("D08", "Escape sin fugas ni humo anormal"),
        ],
    },
    {
        "id": "E",
        "titulo": "Sistema hidráulico y mecánico",
        "items": [
            _i("E01", "Mangueras y conexiones hidráulicas sin fugas ni abultamientos", critico=True),
            _i("E02", "Cilindros hidráulicos"),
            _i("E03", "Frenos de servicio", critico=True),
            _i("E04", "Freno de parqueo", critico=True),
            _i("E05", "Dirección", critico=True),
            _i("E06", "Embrague, transmisión y cambios"),
            _i("E07", "Suspensión"),
            _i("E08", "Ruidos o vibraciones anormales"),
        ],
    },
    {
        "id": "F",
        "titulo": "Luces y señales",
        "items": [
            _i("F01", "Luces bajas", critico=True),
            _i("F02", "Luces altas"),
            _i("F03", "Direccionales"),
            _i("F04", "Luces de parqueo o intermitentes"),
            _i("F05", "Luces de freno", critico=True),
            _i("F06", "Luz de reversa"),
            _i("F07", "Luces de trabajo"),
            _i("F08", "Baliza o luz estroboscópica", critico=True),
            _i("F09", "Alarma de reversa", critico=True),
            _i("F10", "Pito o bocina"),
            _i("F11", "Luces e indicadores del tablero"),
            _i("F12", "Cámara o sensores de reversa"),
            _i("F13", "Cintas reflectivas y señalización del equipo"),
        ],
    },
    {
        "id": "G",
        "titulo": "Cabina y puesto del operador",
        "items": [
            _i("G01", "Asiento y cinturón de seguridad", critico=True),
            _i("G02", "Estructura de protección ROPS/FOPS, cuando aplique", critico=True),
            _i("G03", "Tablero sin alertas activas"),
            _i("G04", "Controles y palancas"),
            _i("G05", "Ventilación o aire acondicionado y limpiaparabrisas"),
            _i("G06", "Parada de emergencia, cuando aplique", critico=True),
        ],
    },
    {
        "id": "H",
        "titulo": "Equipos de emergencia",
        "items": [
            _i("H01", "Extintor vigente y cargado", critico=True),
            _i("H02", "Botiquín completo y vigente"),
        ],
    },
    {
        "id": "I",
        "titulo": "Kit de carretera",
        "items": [
            _i("I01", "Señales triangulares o conos"),
            _i("I02", "Gato y cruceta"),
            _i("I03", "Tacos o calzas"),
            _i("I04", "Llanta de repuesto, cuando aplique"),
            _i("I05", "Herramienta básica"),
            _i("I06", "Linterna"),
            _i("I07", "Cables de arranque o pasacorriente"),
        ],
    },
    {
        "id": "J",
        "titulo": "Kit antiderrame",
        "items": [
            _i("J01", "Material absorbente (paños, barreras o cordones, arena o aserrín)"),
            _i("J02", "Bolsas o recipientes para residuos contaminados"),
            _i("J03", "Pala, guantes y gafas del kit"),
            _i("J04", "Sin derrames visibles bajo el equipo"),
        ],
    },
    {
        "id": "K",
        "titulo": "Implementos y accesorios",
        "items": [
            _i("K01", "Cuchara, balde, hoja o cuchilla"),
            _i("K02", "Dientes y cuchillas de corte"),
            _i("K03", "Acople rápido y su pasador de seguridad", critico=True),
            _i("K04", "Cables, cadenas, eslingas y ganchos con seguro, cuando aplique", critico=True),
            _i("K05", "Martillo u otros accesorios hidráulicos, cuando aplique"),
        ],
    },
]

# Secciones L: solo una (o ninguna) según tipo detectado.
SECCIONES_TIPO: List[dict] = [
    {
        "id": "L_retro",
        "titulo": "Específicos: retroexcavadora y excavadora",
        "match": ["retroexcavadora", "excavadora", "excavador", "backhoe"],
        "items": [
            _i("L01", "Estabilizadores"),
            _i("L02", "Brazo"),
            _i("L03", "Giro de la torreta"),
        ],
    },
    {
        "id": "L_volqueta",
        "titulo": "Específicos: volqueta y camión",
        "match": ["volqueta", "camion", "camión", "dump"],
        "items": [
            _i("L11", "Volco y cierre del cajón"),
            _i("L12", "Carpa o malla de cubierta"),
            _i("L13", "Sistema neumático"),
            _i("L14", "Enganche"),
        ],
    },
    {
        "id": "L_vibro",
        "titulo": "Específicos: vibrocompactador y rodillo",
        "match": ["vibro", "compactador", "rodillo", "roller"],
        "items": [
            _i("L21", "Sistema de vibración"),
            _i("L22", "Rascadores del tambor"),
            _i("L23", "Riego de agua"),
        ],
    },
    {
        "id": "L_motoniveladora",
        "titulo": "Específicos: motoniveladora y cargador",
        "match": ["motoniveladora", "niveladora", "cargador", "loader", "bulldozer", "buldócer"],
        "items": [
            _i("L31", "Cuchilla"),
            _i("L32", "Brazo de elevación"),
            _i("L33", "Articulación central y su bloqueo"),
        ],
    },
    {
        "id": "L_minicargador",
        "titulo": "Específicos: minicargador",
        "match": ["minicargador", "skid", "bobcat"],
        "items": [
            _i("L41", "Barra de seguridad"),
            _i("L42", "Acople de implementos"),
        ],
    },
    {
        "id": "L_grua",
        "titulo": "Específicos: grúa",
        "match": ["grua", "grúa", "crane"],
        "items": [
            _i("L51", "Tabla de cargas"),
            _i("L52", "Limitador de carga"),
            _i("L53", "Estabilizadores"),
            _i("L54", "Cable de izaje"),
            _i("L55", "Gancho"),
        ],
    },
    {
        "id": "L_planta",
        "titulo": "Específicos: mezcladora, planta eléctrica y compresor",
        "match": ["mezcladora", "planta", "compresor", "generador"],
        "items": [
            _i("L61", "Guardas de partes móviles"),
            _i("L62", "Cableado"),
            _i("L63", "Conexión a tierra"),
            _i("L64", "Manómetros"),
        ],
    },
    {
        "id": "L_manual",
        "titulo": "Específicos: equipos de corte y compactación manual",
        "match": ["cortadora", "placa", "apisonador", "bailarina", "martillo demoledor"],
        "items": [
            _i("L71", "Guardas"),
            _i("L72", "Discos o placas"),
            _i("L73", "Mangueras"),
        ],
    },
]


def detectar_tipo_especifico(equipo_nombre: Any = "", tipo: Any = "") -> Optional[str]:
    blob = f"{equipo_nombre or ''} {tipo or ''}".lower()
    # Normalizar acentos básicos
    for a, b in (("á", "a"), ("é", "e"), ("í", "i"), ("ó", "o"), ("ú", "u"), ("ü", "u")):
        blob = blob.replace(a, b)
    for sec in SECCIONES_TIPO:
        for kw in sec.get("match") or []:
            kw_n = kw.lower()
            for a, b in (("á", "a"), ("é", "e"), ("í", "i"), ("ó", "o"), ("ú", "u")):
                kw_n = kw_n.replace(a, b)
            if kw_n and kw_n in blob:
                return sec["id"]
    return None


def secciones_para_equipo(equipo_nombre: Any = "", tipo: Any = "") -> List[dict]:
    out = deepcopy(SECCIONES_BASE)
    tid = detectar_tipo_especifico(equipo_nombre, tipo)
    if tid:
        for sec in SECCIONES_TIPO:
            if sec["id"] == tid:
                out.append(deepcopy({k: v for k, v in sec.items() if k != "match"}))
                break
    return out


def get_config(
    *,
    contrato_id: Optional[int] = None,
    override: Optional[dict] = None,
    equipo_nombre: Any = "",
    tipo: Any = "",
) -> dict:
    """Config efectiva. `override` puede traer umbral_ponderado y/o secciones."""
    cfg = {
        "codigo_formato": CODIGO_FORMATO,
        "titulo_formato": TITULO_FORMATO,
        "version_formato": VERSION_FORMATO,
        "umbral_ponderado": UMBRAL_PONDERADO_DEFAULT,
        "max_fotos": MAX_FOTOS_PREOPERACIONAL,
        "pesos_estado": dict(PESOS_ESTADO),
        "secciones": secciones_para_equipo(equipo_nombre, tipo),
        "contrato_id": contrato_id,
    }
    if isinstance(override, dict) and override:
        if override.get("umbral_ponderado") is not None:
            try:
                cfg["umbral_ponderado"] = float(override["umbral_ponderado"])
            except (TypeError, ValueError):
                pass
        if isinstance(override.get("secciones"), list) and override["secciones"]:
            cfg["secciones"] = deepcopy(override["secciones"])
        if override.get("max_fotos") is not None:
            try:
                cfg["max_fotos"] = int(override["max_fotos"])
            except (TypeError, ValueError):
                pass
    return cfg


def flat_items(secciones: List[dict]) -> List[dict]:
    items: List[dict] = []
    for sec in secciones or []:
        for it in sec.get("items") or []:
            if isinstance(it, dict) and it.get("id"):
                items.append(it)
    return items
