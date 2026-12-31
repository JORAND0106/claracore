-- =============================================================================
-- Fase 1 · Script A · SOLO LECTURA
-- Lista contratos con contratista, NIT, interventoría y cantidad de usuarios.
--
-- Este script NO modifica datos ni estructura.
-- La única sentencia ejecutable es un SELECT.
--
-- Cómo ejecutarlo:
--   1. Supabase → proyecto de ClaraCore → SQL Editor → New query
--   2. Pegar TODO este archivo
--   3. Run
--   4. Copiar el resultado y pegarlo en el chat
--
-- Criterio de «contrato activo»:
--   La plataforma no tiene un campo de contrato cerrado.
--   Las fases existentes son PRESUPUESTO y LIQUIDACION.
--   Este listado incluye todos los contratos y muestra la fase,
--   para no dejar ninguno fuera del empaquetado.
--
-- Cantidad de usuarios:
--   Usuarios distintos vinculados al contrato como contrato principal
--   (usuarios.contrato_id) o como contrato adicional (usuario_contratos).
--   Se excluyen los usuarios con estado «rechazado».
--   Se incluyen pendientes y aprobados.
-- =============================================================================

SELECT
  c.id AS contrato_id,
  c.numero AS contrato,
  c.contratista,
  c.nit AS nit_contratista,
  c.interventoria,
  COALESCE(NULLIF(btrim(c.fase), ''), 'PRESUPUESTO') AS fase,
  COUNT(DISTINCT u.id) AS cantidad_usuarios,
  COUNT(DISTINCT u.id) FILTER (
    WHERE lower(btrim(COALESCE(u.estado, ''))) = 'aprobado'
  ) AS usuarios_aprobados,
  COUNT(DISTINCT u.id) FILTER (
    WHERE lower(btrim(COALESCE(u.estado, ''))) = 'pendiente'
  ) AS usuarios_pendientes
FROM public.contratos c
LEFT JOIN (
  SELECT u1.id AS usuario_id, u1.contrato_id AS contrato_id
  FROM public.usuarios u1
  WHERE u1.contrato_id IS NOT NULL

  UNION

  SELECT uc.usuario_id, uc.contrato_id
  FROM public.usuario_contratos uc
  WHERE uc.usuario_id IS NOT NULL
    AND uc.contrato_id IS NOT NULL
) vinculo
  ON vinculo.contrato_id = c.id
LEFT JOIN public.usuarios u
  ON u.id = vinculo.usuario_id
 AND lower(btrim(COALESCE(u.estado, ''))) <> 'rechazado'
GROUP BY
  c.id,
  c.numero,
  c.contratista,
  c.nit,
  c.interventoria,
  c.fase
ORDER BY
  c.numero,
  c.id;
