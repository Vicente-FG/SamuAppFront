import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compartirPrediccionPDF } from './compartir'
import { establecerToken, limpiarToken } from './auth/token'

const { guardar, agregarImagen } = vi.hoisted(() => ({
  guardar: vi.fn(),
  agregarImagen: vi.fn(),
}))

vi.mock('html2canvas', () => ({
  default: vi.fn(async () => ({
    width: 794,
    height: 1123,
    toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
  })),
}))

vi.mock('jspdf', () => ({
  jsPDF: vi.fn(() => ({ addImage: agregarImagen, save: guardar })),
}))

const HTML_REPORTE = [
  '<!DOCTYPE html>',
  '<html lang="es"><head><style>body { color: #000; }</style></head>',
  '<body><h1>Reporte de Prediccion</h1><p>pr_ABCDEFGH</p></body></html>',
].join('')

function respuestaJson(cuerpo, estado = 200) {
  return {
    ok: estado >= 200 && estado < 300,
    status: estado,
    json: async () => cuerpo,
  }
}

function respuestaOk() {
  return respuestaJson({
    html: HTML_REPORTE,
    prediction_id: 'pr_ABCDEFGH',
    accion: 'generar_pdf',
  })
}

describe('compartirPrediccionPDF', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.samuapp.cl')
    limpiarToken()
    guardar.mockClear()
    agregarImagen.mockClear()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    limpiarToken()
  })

  it('llama al servicio con una URL absoluta y no con la ruta relativa de la SPA', async () => {
    const fetchMock = vi.fn(async () => respuestaOk())
    vi.stubGlobal('fetch', fetchMock)
    establecerToken('dev:operador:op_1')

    await compartirPrediccionPDF('pr_ABCDEFGH')

    const [url] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.samuapp.cl/api/v1/predictions/pr_ABCDEFGH/share')
  })

  it('adjunta el token de identidad en la cabecera Authorization', async () => {
    const fetchMock = vi.fn(async () => respuestaOk())
    vi.stubGlobal('fetch', fetchMock)
    establecerToken('dev:operador:op_1')

    await compartirPrediccionPDF('pr_ABCDEFGH')

    const [, opciones] = fetchMock.mock.calls[0]
    expect(opciones.headers.Authorization).toBe('Bearer dev:operador:op_1')
  })

  it('dispara la descarga del PDF con el nombre de la prediccion', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuestaOk()))
    establecerToken('dev:operador:op_1')

    await compartirPrediccionPDF('pr_ABCDEFGH')

    expect(agregarImagen).toHaveBeenCalledTimes(1)
    expect(guardar).toHaveBeenCalledWith('prediccion-pr_ABCDEFGH.pdf')
  })

  it('falla de forma explicita si falta VITE_API_BASE_URL', async () => {
    vi.stubEnv('VITE_API_BASE_URL', '')
    establecerToken('dev:operador:op_1')

    await expect(compartirPrediccionPDF('pr_ABCDEFGH')).rejects.toMatchObject({
      codigo: 'failed-precondition',
    })
  })

  it('falla de forma explicita si no hay sesion vigente', async () => {
    const fetchMock = vi.fn(async () => respuestaOk())
    vi.stubGlobal('fetch', fetchMock)

    await expect(compartirPrediccionPDF('pr_ABCDEFGH')).rejects.toMatchObject({
      codigo: 'unauthenticated',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('traduce un 401 del servicio a unauthenticated', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        respuestaJson({ error: { code: 'unauthenticated', message: 'Token invalido.' } }, 401),
      ),
    )
    establecerToken('dev:operador:op_1')

    await expect(compartirPrediccionPDF('pr_ABCDEFGH')).rejects.toMatchObject({
      codigo: 'unauthenticated',
    })
  })

  it('rechaza una respuesta que no trae el reporte', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuestaJson({ prediction_id: 'pr_ABCDEFGH' })))
    establecerToken('dev:operador:op_1')

    await expect(compartirPrediccionPDF('pr_ABCDEFGH')).rejects.toMatchObject({
      codigo: 'failed-precondition',
    })
  })

  it('rechaza una respuesta que no es JSON valido', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token')
        },
      })),
    )
    establecerToken('dev:operador:op_1')

    await expect(compartirPrediccionPDF('pr_ABCDEFGH')).rejects.toMatchObject({
      codigo: 'internal',
    })
  })

  it('no deja el contenedor temporal en el documento', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => respuestaOk()))
    establecerToken('dev:operador:op_1')
    const antes = document.body.childElementCount

    await compartirPrediccionPDF('pr_ABCDEFGH')

    expect(document.body.childElementCount).toBe(antes)
  })
})
