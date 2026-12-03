import { ErrorPrediccion } from './errores'
import { obtenerToken } from './auth/token'
import { emitir, EVENTO_SESION_EXPIRADA } from './eventos'
import { construirUrl, exigirUrlBase, leerError, leerJson, pedir } from './http'

/**
 * Adaptador HTTP preparado para el contrato §4.9.
 *
 * Se activa con VITE_ADAPTADOR_PREDICCION=http y VITE_API_BASE_URL.
 *
 * El cuerpo enviado es { data, notas?, siniestroRef? }. La ubicacion de
 * siniestroRef queda pendiente de confirmacion (ver README).
 *
 * La cabecera `Authorization: Bearer <token>` se adjunta automaticamente
 * cuando hay una sesion vigente (§4.9). Si el servicio responde 401, el token
 * dejo de ser valido: se emite `EVENTO_SESION_EXPIRADA` para que la interfaz
 * vuelva al inicio de sesion sin perder el formulario capturado (CA-01.6).
 */
export async function adaptadorHttp(payload) {
  const base = exigirUrlBase()
  const ruta = String(import.meta.env.VITE_API_PREDICT_PATH ?? '/api/v1/predictions').trim()
  const url = construirUrl(ruta, base)

  const cuerpo = { data: payload.data }
  if (payload.notas) cuerpo.notas = payload.notas
  if (payload.siniestroRef) cuerpo.siniestroRef = payload.siniestroRef

  const cabeceras = { 'Content-Type': 'application/json' }
  const token = obtenerToken()
  if (token) cabeceras.Authorization = `Bearer ${token}`

  const respuesta = await pedir(url, {
    method: 'POST',
    headers: cabeceras,
    body: JSON.stringify(cuerpo),
  })

  if (!respuesta.ok) {
    const { codigo, mensaje } = await leerError(respuesta)
    if (codigo === 'unauthenticated') {
      emitir(EVENTO_SESION_EXPIRADA, { motivo: 'token-rechazado' })
    }
    throw new ErrorPrediccion(mensaje, { codigo })
  }

  return leerJson(respuesta, 'La respuesta del servicio no es JSON válido.')
}
