import { ErrorPrediccion, MENSAJES_ERROR } from './errores'
import { ES_MODO_DEMO } from './prediccion'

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
 * Genera y descarga un PDF con la información de la predicción.
 *
 * Envía el ID de la predicción al backend, el cual responde con el HTML
 * formateado. El frontend usa html2canvas + jsPDF para convertir ese HTML
 * a un PDF en formato A4 de una página y dispara la descarga en el
 * navegador del usuario.
 *
 * Flujo:
 *   1. POST /api/v1/predictions/{id}/share  -> { html, accion: 'generar_pdf' }
 *   2. el HTML se inserta en un contenedor temporal fuera de pantalla
 *   3. html2canvas(contenedor) -> imagen PNG de la página
 *   4. jsPDF -> insertar la imagen
 *   5. pdf.save() -> dispara la descarga del usuario
 */
export async function compartirPrediccionPDF(predictionId) {
  if (!predictionId) {
    throw new ErrorPrediccion(
      'No hay una predicción identificada para generar el reporte PDF.',
      { codigo: 'failed-precondition' },
    )
  }

  let respuesta
  try {
    respuesta = await fetch(`/api/v1/predictions/${predictionId}/share`, {
      method: 'POST',
      headers: { Accept: 'application/json' },
    })
  } catch (causa) {
    throw new ErrorPrediccion(MENSAJES_ERROR.unavailable, {
      codigo: 'unavailable',
      causa,
    })
  }

  if (!respuesta.ok) {
    const codigo = respuesta.status // 404, 401, 500, etc.
    let detalle = ''
    try {
      const json = await respuesta.json()
      detalle = json?.error?.message ?? json?.message ?? ''
    } catch {
      detalle = ''
    }
    throw new ErrorPrediccion(detalle || MENSAJES_ERROR[codigo] || 'Error desconocido', { codigo })
  }

  const data = await respuesta.json()

  if (data.accion !== 'generar_pdf' || !data.html) {
    throw new ErrorPrediccion(
      'El servicio no retorno un reporte PDF valido.',
      { codigo: 'failed-precondition' },
    )
  }

  const html2canvas = (await import('html2canvas')).default
  const { jsPDF } = await import('jspdf')

  // Insertar temporalmente el HTML en el DOM para capturarlo.
  const tempDiv = document.createElement('div')
  tempDiv.innerHTML = data.html
  tempDiv.style.position = 'absolute'
  tempDiv.style.left = '-9999px'
  tempDiv.style.top = '-9999px'
  document.body.appendChild(tempDiv)

  try {
    const canvas = await html2canvas(tempDiv, {
      scale: 2, // mayor resolucion
      useCORS: true,
      letterRendering: false,
    })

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
