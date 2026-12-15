import { PdfPro } from './pdf-pro.js';
import worker from './worker.js';

console.log('🧪 Iniciando Bateria de Testes do PDF & DANFE Pro...');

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

const svg = PdfPro.renderDanfeSvg();
assert(svg.includes('<svg') && svg.includes('DANFE SIMPLIFICADA'), 'Renderiza DANFE Simplificada em SVG');

const resPdf = await worker.fetch(new Request('https://api.test/api/pdf/gerar.pdf'));
assert(resPdf.status === 200 && resPdf.headers.get('Content-Type') === 'application/pdf', 'Worker entrega arquivo application/pdf nativo');

// Worker seguro publicado nao entrega DANFE falsa: rota removida = 404,
// escrita fora de GET/POST de geracao = 405, health sem chave = 200.
const resSvg = await worker.fetch(new Request('https://api.test/api/pdf/danfe.svg'));
assert(resSvg.status === 404, 'Worker nao entrega DANFE falsa (rota danfe.svg retorna 404)');

const res405 = await worker.fetch(new Request('https://api.test/api/pdf/gerar.pdf', { method: 'DELETE' }));
assert(res405.status === 405, 'DELETE retorna 405 (metodos fechados)');

const resHealth = await worker.fetch(new Request('https://api.test/health'));
assert(resHealth.status === 200, 'GET /health sem chave retorna 200');

const resValidar = await worker.fetch(new Request('https://api.test/api/pdf/nfe/validar?chave=123'));
const validarBody = await resValidar.json();
assert(resValidar.status === 200 && validarBody.valida === false, 'Validacao rejeita chave curta sem inventar documento');

console.log(`\n🎉 Todos os ${pass} testes do PDF Pro passaram com 100% de sucesso!`);
