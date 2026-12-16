# PDF Pro API

[![Cloudflare Workers](https://img.shields.io/badge/Runtime-Cloudflare%20Workers-F38020.svg)](https://workers.cloudflare.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

API pública, sem chave e sem dependências, para gerar PDF em JavaScript no Cloudflare Worker (`worker.js`). Versão 2.0.1, host conferido em 2026-12-16: `https://pdf-pro-api.ssharlatublin.workers.dev`.

## O que gera

- **Modelos prontos:** `simples`, `documento`, `relatorio`, `recibo` e `orcamento`.
- **Cabeçalho em todas as páginas:** empresa, subtítulo e logo PNG/JPEG.
- **Rodapé em todas as páginas:** texto e `Página X de Y`.
- **Tabelas:** colunas com largura proporcional e alinhamento, quebra de texto na célula, linhas zebradas, total e cabeçalho repetido quando a tabela continua em outra página.
- **Imagens:** PNG e JPEG embutidos por base64/data URL, com legenda e tamanho máximo contido na página. PNG com transparência mantém o canal alfa.
- **Campos:** cartões de rótulo/valor para cliente, aparelho, período, prazo etc.
- **Blocos livres:** título, texto, lista, campos, tabela, imagem, espaço, separador, assinatura e quebra de página.
- **Página:** A4, A5 ou Carta, retrato ou paisagem, margem configurável.
- **Compatibilidade:** o formato antigo `{ "titulo": "...", "linhas": [...] }` continua funcionando, com acentos e várias páginas.

Não há rota de DANFE e a API não inventa documento fiscal. A rota de NF-e apenas confere formato e dígito verificador da chave de 44 dígitos.

## Endpoints

| Método | Rota | Descrição |
|---|---|---|
| GET | `/health` ou `/` | Versão, modelos, recursos, limites e rotas |
| GET | `/api/pdf/modelos` | Descrição dos modelos e exemplo completo |
| GET | `/api/pdf/gerar.pdf?titulo=&linha=&arquivo=` | PDF simples por query |
| POST | `/api/pdf/gerar` | PDF simples ou estruturado por JSON |
| GET | `/api/pdf/nfe/validar?chave=` | Valida chave NF-e/NFC-e de 44 dígitos |

## Exemplo: orçamento com tabela, logo e foto

```bash
curl -X POST "https://pdf-pro-api.ssharlatublin.workers.dev/api/pdf/gerar" \
  -H "Content-Type: application/json" \
  -d @orcamento.json \
  -o orcamento.pdf
```

`orcamento.json`:

```json
{
  "modelo": "orcamento",
  "titulo": "Orçamento",
  "subtitulo": "Aparelho avaliado em bancada",
  "cabecalho": {
    "empresa": "Minha Assistência",
    "subtitulo": "Rua Exemplo, 123 - São Paulo/SP",
    "logo": { "dados": "data:image/png;base64,..." }
  },
  "rodape": { "texto": "Orçamento válido por 7 dias", "paginas": true },
  "campos": [
    { "rotulo": "Cliente", "valor": "José" },
    { "rotulo": "Aparelho", "valor": "Smartphone" }
  ],
  "tabela": {
    "titulo": "Itens",
    "colunas": [
      { "titulo": "Descrição", "largura": 3 },
      { "titulo": "Qtd", "largura": 0.7, "alinhamento": "centro" },
      { "titulo": "Valor", "largura": 1.2, "alinhamento": "direita" }
    ],
    "linhas": [["Troca de tela", "1", "R$ 350,00"]],
    "totais": ["Total", "1", "R$ 350,00"]
  },
  "imagens": [
    { "dados": "data:image/jpeg;base64,...", "legenda": "Foto do aparelho", "largura": 420 }
  ],
  "observacoes": "Garantia de 90 dias no serviço.",
  "valor_total": "R$ 350,00",
  "arquivo": "orcamento.pdf"
}
```

## Outros campos aceitos

```json
{
  "pagina": { "tamanho": "A4", "orientacao": "retrato", "margem": 42 },
  "tema": { "primaria": "#2563eb", "texto": "#111827", "suave": "#64748b" },
  "blocos": [
    { "tipo": "titulo", "texto": "Detalhes", "nivel": 2 },
    { "tipo": "texto", "texto": "Parágrafo livre." },
    { "tipo": "lista", "itens": ["Item um", "Item dois"] },
    { "tipo": "assinatura", "rotulo": "Responsável" }
  ],
  "metadados": { "autor": "Minha Empresa", "assunto": "Orçamento" }
}
```

## Acesso, limites e segurança

- Sem chave de API: nenhuma chave é exigida nem eleva o limite.
- Antiabuso por IP: 60 pontos/minuto, escopo aproximado por isolate. Requisição comum custa 1 ponto; corpo grande custa 1 ponto a cada 256 KiB, cobrado pelo tamanho declarado antes da leitura e conferido na leitura com teto. Respostas trazem `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` e `X-RateLimit-Scope`; excesso retorna `429` com `Retry-After` real.
- Corpo POST até 2 MiB. Até 8 imagens, cada uma até 768 KiB e 1,5 MiB no total.
- Imagem só entra embutida em base64/data URL. URL externa é recusada, então a API não busca endereço informado pelo chamador.
- Até 60 páginas, 2.000 linhas de tabela/texto simples e 12 colunas por tabela.
- POST só gera PDF. Rotas de leitura com POST e métodos diferentes de GET/POST/OPTIONS retornam `405` com `Allow`; entrada inválida retorna `400` com `campo`; corpo acima do limite retorna `413`.
- `/health` tem cache público curto e `/api/pdf/modelos` cache público maior, ambos com `ETag`/`304`. Erros vão com `Cache-Control: no-store`.
- PDF gerado vai com `Cache-Control: private, no-store`, porque pode conter dado do chamador. Nome em `arquivo` é sanitizado e sempre termina em `.pdf`.
- Sem `titulo`/`arquivo`, os padrões são genéricos: `Documento` e `documento.pdf`.

## Testes

```bash
node test.js
```

## Licença

MIT — consulte [LICENSE](LICENSE).
