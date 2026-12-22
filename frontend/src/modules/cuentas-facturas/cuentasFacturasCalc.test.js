import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { faltantesLinea, puedeEditarFila, puedeEliminarFila, valorNeto } from './cuentasFacturasCalc.js'
import { accesoCuentasFacturas } from './cuentasFacturasPermisos.js'

describe('cuentas y facturas', () => {
  it('el cargo Administrador entra y la validación sigue en la matriz', () => {
    const gerencia = accesoCuentasFacturas({
      cargo_nombre: ' Administradór ',
      rol_nombre: 'Contratista Gerencial',
      permisos: [],
    }, 4)
    assert.equal(gerencia.puedeEntrar, true)
    assert.equal(gerencia.validar, false)
    assert.equal(gerencia.cargoAdministrador, true)
    const soloRol = accesoCuentasFacturas({
      rol_nombre: 'Administrador',
      cargo_nombre: 'Residente',
      permisos: [],
    }, 4)
    assert.equal(soloRol.puedeEntrar, false)
    assert.equal(valorNeto(100000, 19000, 4000, 0, 1000), 114000)
  })

  it('la pantalla conserva el teclado y no usa el otro módulo', () => {
    const texto = readFileSync(new URL('./ModuloCuentasFacturas.jsx', import.meta.url), 'utf8')
    const app = readFileSync(new URL('../../App.jsx', import.meta.url), 'utf8')
    assert.equal(texto.includes('contabilidad'), false)
    assert.equal(texto.includes('manejarTeclaCajaMenor'), true)
    const carga = readFileSync(new URL('./CuentasFacturasCarga.jsx', import.meta.url), 'utf8')
    assert.equal(carga.includes('multiple'), true)
    assert.equal(carga.includes('Suelte los archivos'), true)
    assert.equal(carga.includes('Crear tipo'), true)
    assert.equal(carga.includes('Fila ${i + 1}: falta'), true)
    assert.equal(carga.includes('guardando.current'), true)
    assert.equal(carga.includes('radicarLote'), true)
    assert.equal(carga.includes('Reintentar'), true)
    assert.equal(carga.includes('Subiendo'), true)
    assert.equal(carga.includes('api.leer'), true)
    assert.equal(carga.includes("nombre.endsWith('.xml')"), true)
    assert.equal(texto.includes('archivoDePortapapeles'), true)
    assert.equal(texto.includes('setAviso(mensaje)'), true)
    assert.equal(carga.includes('api.tipos'), true)
    assert.equal(texto.includes('Razón social'), true)
    assert.equal(texto.includes('>Tercero<'), false)
    assert.equal(faltantesLinea({ tipo_id: 1, fecha_documento: '2026-12-01', numero_documento: '1', tercero_documento: '900', tercero_razon_social: 'A', descripcion: 'x', archivo: {}, ficha: [{ nombre: 'RUT', obligatorio: true, estado: 'pendiente' }] }).includes('RUT'), true)
    assert.equal(texto.includes('role="dialog"'), true)
    assert.equal(texto.includes('Seleccionar todas'), true)
    assert.equal(texto.includes('Valor acumulado'), true)
    assert.equal(texto.includes('card.valor'), true)
    assert.equal(texto.includes('validarBloque'), true)
    assert.equal(texto.includes('Confirmar eliminación'), true)
    const detalle = readFileSync(new URL('./CuentasFacturasDetalle.jsx', import.meta.url), 'utf8')
    assert.equal(detalle.includes('Campo'), true)
    assert.equal(detalle.includes('Radicado No.'), true)
    assert.equal(detalle.includes('manejarTeclaCajaMenor'), true)
    assert.equal(detalle.includes('radicarDatos'), true)
    assert.equal(detalle.includes('subirArchivo'), true)
    assert.equal(texto.includes('incorporar'), true)
    assert.equal(texto.includes('marcarValidados'), true)
    assert.equal(puedeEliminarFila({ estado: 'radicado' }, { eliminar: true }), true)
    assert.equal(puedeEliminarFila({ estado: 'aprobado' }, { eliminar: true }), false)
    assert.equal(puedeEliminarFila({ estado: 'aprobado' }, { eliminar: true, accesoTotal: true }), true)
    assert.equal(puedeEditarFila({ estado: 'validado' }, { editar: true }), false)
    assert.equal(app.includes("['cuentas_facturas'"), true)
  })
})
