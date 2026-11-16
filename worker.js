/**
 * worker.js — Cloudflare Worker Anycast para PDF, DANFE & Recibos Pro API
 *
 * @license MIT
 */

import { PdfPro } from './pdf-pro.js';

const SECURITY_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key',
  'Access-Control-Max-Age': '86400',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Ponte-Version': '3.0.0'
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' }
  });
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: SECURITY_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, '') || '/';

    if (path === '/' || path === '/health' || path === '/status' || path === '/api/pdf/health') {
      return jsonResponse({
        ok: true,
        service: 'PDF, DANFE & Recibos Pro API',
        version: '1.0.0',
        status: 'online',
        rotas: [
          'GET /api/pdf/danfe.svg?chave=...',
          'GET /api/pdf/gerar.pdf?titulo=...',
          'GET /api/pdf/nfe/validar?chave=...'
        ]
      });
    }

    if (path === '/api/pdf/nfe/validar' || path === '/api/nfe/validar') {
      const chave = url.searchParams.get('chave') || '35261100000000000191550010000123451000123455';
      return jsonResponse({ ok: true, ...PdfPro.validarChaveNfe(chave) });
    }

    if (path.endsWith('/danfe.svg') || path === '/api/pdf/danfe') {
      const svg = PdfPro.renderDanfeSvg({
        chaveAcesso: url.searchParams.get('chave') || '35261100000000000191550010000123451000123455',
        emitente: url.searchParams.get('emitente') || 'OZPRO TECNOLOGIA E INFRAESTRUTURA S/A',
        valorTotal: url.searchParams.get('valor') || 'R$ 1.480,00'
      });
      return new Response(svg, {
        status: 200,
        headers: { ...SECURITY_HEADERS, 'Content-Type': 'image/svg+xml; charset=utf-8' }
      });
    }

    if (path.endsWith('.pdf') || path === '/api/pdf/gerar') {
      const titulo = url.searchParams.get('titulo') || 'COMPROVANTE OFICIAL PONTE API';
      const pdfBytes = PdfPro.gerarPdfBinario({
        titulo,
        linhas: [
          'Documento autenticado na Borda Cloudflare Anycast',
          'Chave NFe: 3526 1100 0000 0000 0191 5500 1000 0123 4510 0012 3455',
          'Valor Total: R$ 1.480,00',
          'Timestamp: ' + new Date().toISOString()
        ]
      });
      return new Response(pdfBytes, {
        status: 200,
        headers: {
          ...SECURITY_HEADERS,
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'inline; filename="documento-ponte.pdf"'
        }
      });
    }

    return jsonResponse({ ok: false, error: 'NOT_FOUND' }, 404);
  }
};
