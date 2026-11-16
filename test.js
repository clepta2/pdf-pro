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

const resSvg = await worker.fetch(new Request('https://api.test/api/pdf/danfe.svg'));
assert(resSvg.status === 200 && resSvg.headers.get('Content-Type').includes('image/svg+xml'), 'Worker entrega DANFE em SVG');

console.log(`\n🎉 Todos os ${pass} testes do PDF Pro passaram com 100% de sucesso!`);
