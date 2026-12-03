/**
 * Piezas compartidas del contrato HTTP con el servicio SAMUAPP.
 *
 * La URL base del servicio vive en `VITE_API_BASE_URL`. Centralizar aqui su
 * resolucion evita el error que mas costa: construir una ruta relativa
 * (`/api/v1/...`), que el navegador resuelve contra el host que sirve la SPA
 * y no contra el backend, y que por eso responde con la pagina de inicio en
 * lugar de con el reporte.
 */

import { ErrorPrediccion, MENSAJES_ERROR } from './errores'

/** Tiempo maximo de espera de la respuesta del servicio, en milisegundos. */
export const TIEMPO_MAXIMO_MS = Number(import.meta.env.VITE_API_TIMEOUT_MS ?? 10000)

/** Codigo del contrato para cada estado HTTP con significado propio. */
export const CODIGO_POR_ESTADO = {
  400: 'invalid-argument',
  401: 'unauthenticated',
  403: 'permission-denied',
  404: 'not-found',
  412: 'failed-precondition',
  429: 'resource-exhausted',
  500: 'internal',
  503: 'unavailable',
  504: 'deadline-exceeded',
}

/**
 * Devuelve la URL base del servicio, sin barra final.
 *
 * @returns {string} vacia si no hay ninguna configurada.
 */
export function urlBase() {
  return String(import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '')
}

/**
 * Exige que la URL base este configurada.
 *
 * @returns {string} la URL base.
 * @throws {ErrorPrediccion} con codigo `failed-precondition`.
 */
export function exigirUrlBase() {
  const base = urlBase()
  if (!base) {
    throw new ErrorPrediccion(
      'El servicio de SAMUAPP no está configurado: falta VITE_API_BASE_URL. Configura la variable o vuelve al adaptador mock.',
      { codigo: 'failed-precondition' },
    )
  }
  return base
}

/**
 * Construye una URL absoluta del servicio a partir de una ruta.
 *
 * @param {string} ruta ruta relativa al servicio, con o sin barra inicial.
 * @param {string} [base] URL base; por defecto, la configurada.
 * @returns {string} URL absoluta.
 */
export function construirUrl(ruta, base = urlBase()) {
  const camino = String(ruta ?? '').trim()
  return `${base}${camino.startsWith('/') ? camino : `/${camino}`}`
}

/**
 * Traduce la respuesta de error del servicio al sobre del contrato.
 *
 * @param {Response} respuesta respuesta con estado distinto de 2xx.
 * @returns {Promise<{codigo: string, mensaje: string}>} codigo y mensaje.
 */
export async function leerError(respuesta) {
  const codigo = CODIGO_POR_ESTADO[respuesta.status] ?? 'internal'
  let detalle = ''
  try {
    const json = await respuesta.json()
    detalle = json?.error?.message ?? json?.message ?? ''
  } catch {
    detalle = ''
  }
  return { codigo, mensaje: detalle || MENSAJES_ERROR[codigo] || 'Error desconocido' }
}

/**
 * Parsea un cuerpo JSON con un mensaje de error explicito.
 *
 * @param {Response} respuesta respuesta con estado 2xx.
 * @param {string} mensaje mensaje del error si el cuerpo no es JSON.
 * @returns {Promise<object>} el cuerpo parseado.
 * @throws {ErrorPrediccion} con codigo `internal`.
 */
export async function leerJson(respuesta, mensaje) {
  try {
    return await respuesta.json()
  } catch (causa) {
    throw new ErrorPrediccion(mensaje, { codigo: 'internal', causa })
  }
}

/**
 * Ejecuta una peticion al servicio con limite de tiempo.
 *
 * @param {string} url URL absoluta del servicio.
 * @param {RequestInit} opciones opciones de la peticion.
 * @returns {Promise<Response>} la respuesta del servicio.
 * @throws {ErrorPrediccion} con codigo `deadline-exceeded` o `unavailable`.
 */
export async function pedir(url, opciones) {
  const controlador = new AbortController()
  const temporizador = setTimeout(() => controlador.abort(), TIEMPO_MAXIMO_MS)
  try {
    return await fetch(url, { ...opciones, signal: controlador.signal })
  } catch (causa) {
    if (causa?.name === 'AbortError') {
      throw new ErrorPrediccion(
        'El servicio no respondió dentro del tiempo esperado. Intenta nuevamente.',
        { codigo: 'deadline-exceeded', causa },
      )
    }
    throw new ErrorPrediccion(MENSAJES_ERROR.unavailable, { codigo: 'unavailable', causa })
  } finally {
    clearTimeout(temporizador)
  }
}
