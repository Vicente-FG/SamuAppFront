import { ErrorPrediccion } from './errores'
import { ES_MODO_DEMO } from './prediccion'
import { obtenerToken } from './auth/token'
import { construirUrl, exigirUrlBase, leerError, leerJson, pedir } from './http'

/** Ancho en pixeles de una hoja A4 a 96 dpi: el ancho de la captura. */
const ANCHO_A4_PX = 794

/**
 * Indica si el flujo de compartir está disponible.
 *
 * Solo está disponible cuando el adaptador de predicción activo es el
 * adaptador HTTP conectado a la API (no en modo demo/mock).
 */
export function puedeCompartir() {
  return !ES_MODO_DEMO
}

/**
 * Construye la URL del endpoint que entrega el reporte de una predicción.
 *
 * La ruta es absoluta a propósito: una ruta relativa la resolvería el
 * navegador contra el host que sirve la SPA y no contra el backend, y el
 * servicio respondería con la página de inicio en lugar del reporte.
 *
 * @param {string} predictionId identificador de la predicción.
 * @returns {string} URL absoluta del servicio.
 */
function urlReporte(predictionId) {
  const base = exigirUrlBase()
  const ruta = String(import.meta.env.VITE_API_PREDICT_PATH ?? '/api/v1/predictions').trim()
  const prefijo = ruta.endsWith('/') ? ruta.slice(0, -1) : ruta
  return construirUrl(`${prefijo}/${encodeURIComponent(predictionId)}/share`, base)
}

/**
 * Convierte el HTML del reporte en un PDF A4 de una página y lo descarga.
 *
 * @param {string} html documento completo con el reporte.
 * @param {string} predictionId identificador de la predicción.
 * @returns {Promise<void>} resuelve cuando el navegador inicia la descarga.
 */
async function descargarReporte(html, predictionId) {
  const html2canvas = (await import('html2canvas')).default
  const { jsPDF } = await import('jspdf')

  // El reporte es un documento completo: se separa el CSS del cuerpo para
  // insertar ambos dentro de un contenedor del documento actual, en lugar de
  // delegar el analisis del HTML al innerHTML del navegador.
  const documento = new DOMParser().parseFromString(html, 'text/html')
  const estilos = Array.from(documento.querySelectorAll('style'))
    .map((hoja) => hoja.textContent ?? '')
    .join('\n')

  const tempDiv = document.createElement('div')
  const hojaEstilos = document.createElement('style')
  hojaEstilos.textContent = estilos
  tempDiv.appendChild(hojaEstilos)
  for (const nodo of Array.from(documento.body.childNodes)) {
    tempDiv.appendChild(document.importNode(nodo, true))
  }

  // El ancho explicito importa: sin el, el div se ajusta al contenido y la
  // captura sale con una escala errática, con el PDF en blanco o deformado.
  tempDiv.style.position = 'fixed'
  tempDiv.style.left = '-10000px'
  tempDiv.style.top = '0'
  tempDiv.style.width = `${ANCHO_A4_PX}px`
  tempDiv.style.background = '#ffffff'
  document.body.appendChild(tempDiv)

  try {
    const canvas = await html2canvas(tempDiv, {
      scale: 2, // mayor resolucion
      backgroundColor: '#ffffff',
      useCORS: true,
      letterRendering: false,
      windowWidth: ANCHO_A4_PX,
    })

    if (!canvas.width || !canvas.height) {
      throw new Error('la captura del reporte salió vacía')
    }

    const pdf = new jsPDF('p', 'mm', 'a4') // formato A4, orientacion vertical

    const imgData = canvas.toDataURL('image/PNG')
    const imgWidth = 210 // ancho A4 en mm
    const imgHeight = (canvas.height * imgWidth) / canvas.width

    // Escalar el contenido para que quepa en una sola pagina A4 con margen
    const margenMm = 15
    const maxAncho = 210 - margenMm * 2
    const maxAlto = 297 - margenMm * 2
    let ancho = imgWidth
    let alto = imgHeight
    if (alto > maxAlto) {
      ancho = (imgWidth * maxAlto) / alto
      alto = maxAlto
    }
    if (ancho > maxAncho) {
      alto = (alto * maxAncho) / ancho
      ancho = maxAncho
    }
    const x = (210 - ancho) / 2
    const y = (297 - alto) / 2
    pdf.addImage(imgData, 'PNG', x, y, ancho, alto)

    // Disparar la descarga (single page: no se agrega pagina adicional)
    pdf.save(`prediccion-${predictionId}.pdf`)
  } catch (error) {
    throw new ErrorPrediccion(
      `No fue posible generar el PDF: ${error.message}`,
      { codigo: 'internal', causa: error },
    )
  } finally {
    // Limpiar el div temporal
    document.body.removeChild(tempDiv)
  }
}

/**
 * Genera y descarga un PDF con la información de la predicción.
 *
 * Pide al backend el reporte ya formateado en HTML y lo convierte en un PDF
 * A4 de una página con html2canvas + jsPDF. La descarga la dispara el
 * navegador del usuario.
 *
 * Flujo:
 *   1. POST {VITE_API_BASE_URL}{VITE_API_PREDICT_PATH}/{id}/share
 *      -> { html, accion: 'generar_pdf' }
 *   2. el HTML se inserta en un contenedor temporal fuera de pantalla
 *   3. html2canvas(contenedor) -> imagen PNG de la página
 *   4. jsPDF -> insertar la imagen
 *   5. pdf.save() -> dispara la descarga del usuario
 *
 * @param {string} predictionId identificador de la predicción.
 * @returns {Promise<void>} resuelve cuando el navegador inicia la descarga.
 */
export async function compartirPrediccionPDF(predictionId) {
  if (!predictionId) {
    throw new ErrorPrediccion(
      'No hay una predicción identificada para generar el reporte PDF.',
      { codigo: 'failed-precondition' },
    )
  }

  const url = urlReporte(predictionId)

  const token = obtenerToken()
  if (!token) {
    throw new ErrorPrediccion(
      'No hay una sesión vigente para compartir la predicción. Inicia sesión nuevamente.',
      { codigo: 'unauthenticated' },
    )
  }

  const respuesta = await pedir(url, {
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  })

  if (!respuesta.ok) {
    const { codigo, mensaje } = await leerError(respuesta)
    throw new ErrorPrediccion(mensaje, { codigo })
  }

  const data = await leerJson(respuesta, 'La respuesta del servicio no es JSON válido.')

  if (data?.accion !== 'generar_pdf' || !data.html) {
    throw new ErrorPrediccion(
      'El servicio no retornó un reporte PDF válido.',
      { codigo: 'failed-precondition' },
    )
  }

  await descargarReporte(data.html, predictionId)
}
