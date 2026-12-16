import { PdfPro } from './pdf-pro.js';
import worker from './worker.js';

let pass = 0;
function assert(cond, msg) {
  if (!cond) throw new Error('FALHA: ' + msg);
  pass++;
  console.log('  ok - ' + msg);
}

async function post(payload) {
  return worker.fetch(new Request('https://api.test/api/pdf/gerar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }));
}

const val = PdfPro.validarChaveNfe('35261100000000000191550010000123451000123455');
assert(val.chave.length === 44 && val.modeloFiscal === '55 (NF-e)', 'decodifica chave de 44 digitos');

const health = await worker.fetch(new Request('https://api.test/health'));
const healthBody = await health.json();
assert(health.status === 200 && healthBody.semChave === true && healthBody.sem_chave === true && healthBody.versao === '2.0.1', 'health sem chave na versao 2.0.1');
assert(healthBody.fonte.tipo === 'regra' && healthBody.frescor.base_atualizada_em === null && healthBody.limite.requisicoesPorMinutoPorIp === 60, 'health declara fonte frescor e limite');
assert(health.headers.get('Cache-Control').includes('public') && health.headers.get('ETag') && health.headers.get('X-RateLimit-Limit') === '60', 'health tem cache ETag e headers de cota');
const health304 = await worker.fetch(new Request('https://api.test/health', { headers: { 'If-None-Match': health.headers.get('ETag') } }));
assert(health304.status === 304, 'health revalida com ETag');
const fakeKey = await worker.fetch(new Request('https://api.test/health', { headers: { 'cf-connecting-ip': '203.0.113.10', 'x-api-key': 'chave-falsa' } }));
assert(fakeKey.headers.get('X-RateLimit-Limit') === '60' && fakeKey.headers.get('X-RateLimit-Remaining') === '59', 'chave falsa nao eleva limite');
assert(healthBody.modelos.includes('orcamento') && healthBody.recursos.some(item => item.includes('tabelas')), 'health anuncia modelos e tabelas');

const models = await worker.fetch(new Request('https://api.test/api/pdf/modelos'));
const modelsBody = await models.json();
assert(models.status === 200 && modelsBody.exemplo.tabela.colunas.length === 3, 'rota de modelos traz exemplo com tabela');
assert(models.headers.get('Cache-Control').includes('s-maxage=3600') && models.headers.get('ETag'), 'modelos estaticos tem cache de borda e ETag');

const legacy = await worker.fetch(new Request('https://api.test/api/pdf/gerar.pdf'));
const legacyText = await legacy.text();
assert(
  legacy.status === 200 &&
    legacy.headers.get('Content-Disposition') === 'inline; filename="documento.pdf"' &&
    legacyText.includes('(Documento)') &&
    !legacyText.includes('OZPro') &&
    !legacyText.includes('DANFE'),
  'formato antigo continua generico, sem nome de produto e sem DANFE'
);

const danfe = await worker.fetch(new Request('https://api.test/api/pdf/danfe.svg'));
assert(danfe.status === 404, 'rota DANFE continua inexistente');

for (const method of ['DELETE', 'PUT', 'PATCH']) {
  const response = await worker.fetch(new Request('https://api.test/api/pdf/gerar', { method }));
  assert(response.status === 405, method + ' retorna 405');
}
for (const readPath of ['/health', '/api/pdf/modelos', '/api/pdf/nfe/validar']) {
  const response = await worker.fetch(new Request('https://api.test' + readPath, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  }));
  assert(response.status === 405, 'POST em rota de leitura ' + readPath + ' retorna 405');
}
const options = await worker.fetch(new Request('https://api.test/api/pdf/gerar', { method: 'OPTIONS' }));
assert(options.status === 204, 'OPTIONS retorna 204');

const accents = await post({
  titulo: 'Relatório TESTE ção',
  linhas: ['Cliente TESTE José - São Paulo', 'Acentuação: ç ã õ é ê à ü']
});
const accentsText = await accents.text();
assert(accentsText.includes('Jos\\351') && accentsText.includes('S\\343o Paulo'), 'acentos preservados em WinAnsi');

const many = await post({
  titulo: 'Muitas linhas',
  linhas: Array.from({ length: 200 }, (_, i) => 'Linha de teste ' + (i + 1))
});
const manyText = await many.text();
assert((manyText.match(/\/Type \/Page /g) || []).length === 5 && manyText.includes('Linha de teste 200'), 'texto simples continua em varias paginas sem cortar');

// PNG transparente 1x1 e JPEG 1x1, apenas para provar os dois decodificadores.
const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGNUTX7dwMDAwMDEAAUAHaAB97ALTgQAAAAASUVORK5CYII=';
const jpeg1x1 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==';
const structured = await post({
  modelo: 'orcamento',
  titulo: 'Orçamento TESTE',
  cabecalho: {
    empresa: 'Assistência TESTE',
    subtitulo: 'Rua Exemplo, 123',
    logo: { dados: png1x1 }
  },
  rodape: { texto: 'Válido por 7 dias', paginas: true },
  campos: [{ rotulo: 'Cliente', valor: 'José TESTE' }],
  tabela: {
    colunas: [
      { titulo: 'Descrição', largura: 3 },
      { titulo: 'Valor', largura: 1, alinhamento: 'direita' }
    ],
    linhas: Array.from({ length: 45 }, (_, i) => ['Serviço TESTE ' + (i + 1), 'R$ 10,00']),
    totais: ['Total', 'R$ 450,00']
  },
  imagens: [{ dados: jpeg1x1, legenda: 'Foto TESTE', largura: 200 }],
  valor_total: 'R$ 450,00',
  arquivo: 'orcamento teste.pdf'
});
const structuredBytes = new Uint8Array(await structured.arrayBuffer());
const structuredText = new TextDecoder('latin1').decode(structuredBytes);
assert(structured.status === 200 && structuredText.startsWith('%PDF-1.4'), 'modelo orcamento gera PDF');
assert(structured.headers.get('Content-Disposition') === 'inline; filename="orcamento-teste.pdf"', 'nome do arquivo sanitizado');
assert((structuredText.match(/\/Type \/Page /g) || []).length >= 2, 'tabela longa quebra em mais de uma pagina');
assert((structuredText.match(/Descri\\347\\343o/g) || []).length >= 2, 'cabecalho da tabela repete na pagina seguinte');
assert(structuredText.includes('/Subtype /Image') && structuredText.includes('/SMask') && structuredText.includes('/DCTDecode'), 'logo PNG transparente e foto JPEG embutidos');
assert(structuredText.includes('P\\341gina 1 de') && structuredText.includes('V\\341lido por 7 dias'), 'rodape com texto e numeracao');
assert(structuredText.includes('/Title (Or\\347amento TESTE)'), 'metadados do PDF preenchidos');

const receipt = await post({
  modelo: 'recibo',
  titulo: 'Recibo TESTE',
  campos: { Cliente: 'Maria TESTE', Referente: 'Serviço TESTE' },
  valor_total: 'R$ 100,00'
});
const receiptText = await receipt.text();
assert(receipt.status === 200 && receiptText.includes('VALOR TOTAL') && receiptText.includes('Assinatura'), 'modelo recibo tem valor e assinatura');

const landscape = await post({
  modelo: 'relatorio',
  titulo: 'Relatório TESTE',
  pagina: { tamanho: 'A5', orientacao: 'paisagem' },
  tabela: { colunas: ['Item'], linhas: [['Um']] }
});
const landscapeText = await landscape.text();
assert(landscapeText.includes('/MediaBox [0 0 595.28 419.53]'), 'A5 paisagem respeita tamanho e orientacao');

const badModel = await post({ modelo: 'inexistente' });
assert(badModel.status === 400 && (await badModel.json()).campo === 'modelo', 'modelo invalido retorna 400 com campo');

const remoteImage = await post({ modelo: 'documento', imagens: [{ dados: 'https://example.com/foto.jpg' }] });
assert(remoteImage.status === 400, 'imagem por URL externa e recusada');

const badImage = await post({ modelo: 'documento', imagens: [{ dados: 'data:image/png;base64,AAAA' }] });
assert(badImage.status === 400, 'imagem invalida retorna 400');

const mediumBody = JSON.stringify({
  titulo: 'Medio',
  linhas: Array.from({ length: 300 }, (_, i) => 'linha media ' + i + ' ' + 'x'.repeat(80))
});
const medium = await worker.fetch(new Request('https://api.test/api/pdf/gerar', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: mediumBody
}));
assert(mediumBody.length > 16384 && medium.status === 200, 'corpo acima do teto antigo continua aceito');

const huge = await post({ titulo: 'Grande', linhas: ['a'.repeat(2100000)] });
assert(huge.status === 413 && huge.headers.get('Cache-Control') === 'no-store', 'corpo acima de 2 MB retorna 413 sem cache');

let limited;
for (let i = 0; i < 61; i++) {
  limited = await worker.fetch(new Request('https://api.test/health', { headers: { 'cf-connecting-ip': '203.0.113.20' } }));
}
assert(limited.status === 429 && Number(limited.headers.get('Retry-After')) >= 1 && limited.headers.get('X-RateLimit-Remaining') === '0', 'antiabuso retorna 429 com Retry-After real');

console.log(`\nTodos os ${pass} testes do PDF Pro passaram.`);
