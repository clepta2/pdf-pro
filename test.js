import { PdfPro } from './pdf-pro.js';
import worker from './worker.js';

console.log('🧪 Iniciando Bateria de Testes do PDF Pro...');

let pass = 0;
function assert(cond, msg) {
  if (!cond) throw new Error('FALHA: ' + msg);
  pass++;
  console.log('  ✅ ' + msg);
}

const val = PdfPro.validarChaveNfe('35261100000000000191550010000123451000123455');
assert(val.chave.length === 44 && val.modeloFiscal === '55 (NF-e)', 'Decodifica chave de 44 dígitos da NF-e');

const pdfStr = PdfPro.gerarPdfBinario({ titulo: 'TESTE PDF', linhas: ['Linha 1'] });
assert(pdfStr.startsWith('%PDF-1.4') && pdfStr.endsWith('%%EOF'), 'Gera estrutura binária PDF 1.4 válida sem dependências');

const resPdf = await worker.fetch(new Request('https://api.test/api/pdf/gerar.pdf'));
assert(resPdf.status === 200 && resPdf.headers.get('Content-Type') === 'application/pdf', 'Worker entrega arquivo application/pdf nativo');

// Padroes genericos: sem nome de produto e sem DANFE no documento padrao.
const padraoTxt = await resPdf.text();
assert(
  resPdf.headers.get('Content-Disposition') === 'inline; filename="documento.pdf"' &&
    padraoTxt.includes('(Documento)') &&
    !padraoTxt.includes('OZPro') &&
    !padraoTxt.includes('DANFE'),
  'Padrao generico Documento/documento.pdf, sem nome de produto e sem DANFE'
);

// Worker seguro publicado nao entrega DANFE falsa: rota removida = 404,
// escrita fora de GET/POST de geracao = 405, health sem chave = 200.
const resSvg = await worker.fetch(new Request('https://api.test/api/pdf/danfe.svg'));
assert(resSvg.status === 404, 'Worker nao entrega DANFE falsa (rota danfe.svg retorna 404)');

for (const metodo of ['DELETE', 'PUT', 'PATCH']) {
  const res405 = await worker.fetch(new Request('https://api.test/api/pdf/gerar', { method: metodo }));
  assert(res405.status === 405, metodo + ' retorna 405 (somente GET/POST/OPTIONS)');
}

const resOptions = await worker.fetch(new Request('https://api.test/api/pdf/gerar', { method: 'OPTIONS' }));
assert(resOptions.status === 204, 'OPTIONS retorna 204 (CORS)');

const resHealth = await worker.fetch(new Request('https://api.test/health'));
const healthBody = await resHealth.json();
assert(
  resHealth.status === 200 && healthBody.semChave === true &&
    !JSON.stringify(healthBody.rotas).toLowerCase().includes('danfe'),
  'GET /health sem chave retorna 200 e nao anuncia rota DANFE'
);

const resValidar = await worker.fetch(new Request('https://api.test/api/pdf/nfe/validar?chave=123'));
const validarBody = await resValidar.json();
assert(resValidar.status === 200 && validarBody.valida === false, 'Validacao rejeita chave curta sem inventar documento');

// Acentos preservados em WinAnsi (escape octal no stream), nao removidos.
const resAcentos = await worker.fetch(new Request('https://api.test/api/pdf/gerar', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    titulo: 'Relatório TESTE ção',
    linhas: ['Cliente TESTE José - São Paulo', 'Acentuação: ç ã õ é ê à ü']
  })
}));
const acentosTxt = await resAcentos.text();
assert(
  resAcentos.status === 200 &&
    acentosTxt.includes('/WinAnsiEncoding') &&
    acentosTxt.includes('Jos\\351') &&
    acentosTxt.includes('S\\343o Paulo') &&
    acentosTxt.includes('\\347'),
  'Acentos preservados via WinAnsi (Jose/Sao Paulo/cedilha no stream)'
);

// Varias paginas A4: 200 linhas nao sao cortadas na primeira pagina.
const resMuitas = await worker.fetch(new Request('https://api.test/api/pdf/gerar', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    titulo: 'Muitas linhas',
    linhas: Array.from({ length: 200 }, (_, i) => 'Linha de teste ' + (i + 1))
  })
}));
const muitasTxt = await resMuitas.text();
const paginas = (muitasTxt.match(/\/Type \/Page /g) || []).length;
assert(
  resMuitas.status === 200 && paginas === 5 && muitasTxt.includes('Linha de teste 200'),
  'Varias paginas A4: 200 linhas geram 5 paginas e a ultima linha esta presente'
);

// Nome de arquivo sanitizado: sem barra, aspas, espaco ou acento no header.
const resNome = await worker.fetch(new Request('https://api.test/api/pdf/gerar', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ titulo: 'Nome', linhas: ['x'], arquivo: 'relatório ../../etc/passwd" teste' })
}));
const disposition = resNome.headers.get('Content-Disposition') || '';
assert(
  resNome.status === 200 &&
    /^inline; filename="[a-zA-Z0-9._-]+\.pdf"$/.test(disposition) &&
    !disposition.includes('/'),
  'Nome de arquivo sanitizado no Content-Disposition: ' + disposition
);

// Limite de corpo: ate 256 KB passa (acima do teto antigo de 16 KB),
// acima de 256 KB retorna 413.
const corpoMedio = JSON.stringify({
  titulo: 'Medio',
  linhas: Array.from({ length: 300 }, (_, i) => 'linha media ' + i + ' ' + 'x'.repeat(80))
});
const resMedio = await worker.fetch(new Request('https://api.test/api/pdf/gerar', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: corpoMedio
}));
assert(
  corpoMedio.length > 16384 && corpoMedio.length <= 262144 && resMedio.status === 200,
  'Corpo entre 16 KB e 256 KB e aceito (' + corpoMedio.length + ' bytes)'
);

const resGrande = await worker.fetch(new Request('https://api.test/api/pdf/gerar', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ titulo: 'Grande', linhas: ['a'.repeat(270000)] })
}));
assert(resGrande.status === 413, 'Corpo acima de 256 KB retorna 413');

console.log(`\n🎉 Todos os ${pass} testes do PDF Pro passaram com 100% de sucesso!`);
