/**
 * Cliente pequeno da PDF Pro API.
 *
 * A geracao do documento acontece no Worker (`worker.js`). Este modulo nao
 * inventa documento fiscal: ele apenas valida o digito verificador de uma
 * chave NF-e/NFC-e e envia o JSON estruturado para a API configurada.
 */

export function validarChaveNfe(chaveInput) {
  const chave = String(chaveInput || '').replace(/\D/g, '');
  if (chave.length !== 44) {
    return { valida: false, motivo: 'A chave deve possuir 44 digitos numericos.' };
  }
  let soma = 0;
  let peso = 2;
  for (let i = 42; i >= 0; i--) {
    soma += Number(chave[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const dvEsperado = (soma * 10) % 11 % 10;
  const dvInformado = Number(chave[43]);
  return {
    valida: dvInformado === dvEsperado,
    chave,
    chaveFormatada: chave.replace(/(\d{4})(?=\d)/g, '$1 '),
    ufCodigo: chave.slice(0, 2),
    anoMesEmissao: chave.slice(2, 6),
    cnpjEmitente: chave.slice(6, 20),
    modeloFiscal: chave.slice(20, 22) === '65' ? '65 (NFC-e)' : '55 (NF-e)',
    serie: chave.slice(22, 25),
    numeroNota: Number(chave.slice(25, 34)),
    dvInformado,
    dvEsperado
  };
}

export async function gerarPdf(payload, { endpoint, fetchImpl = globalThis.fetch } = {}) {
  if (!endpoint) throw new Error('Informe o endpoint da PDF Pro API.');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('O payload do PDF deve ser um objeto.');
  }
  const response = await fetchImpl(endpoint.replace(/\/$/, '') + '/api/pdf/gerar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`PDF Pro API retornou ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

export const PdfPro = { validarChaveNfe, gerarPdf };
export default PdfPro;
