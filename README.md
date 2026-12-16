# PDF Pro API

[![Cloudflare Workers](https://img.shields.io/badge/Runtime-Cloudflare%20Workers-F38020.svg)](https://workers.cloudflare.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

API pública, sem chave e sem dependências, para gerar PDF em JavaScript no Cloudflare Worker (`worker.js`). Host conferido em 2026-12-15: `https://pdf-pro-api.ssharlatublin.workers.dev`.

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
| GET/POST | `/api/pdf/nfe/validar?chave=` | Valida chave NF-e/NFC-e de 44 dígitos |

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
- Antiabuso por IP: 60 pontos/minuto. Requisição comum custa 1 ponto; corpo grande custa 1 ponto a cada 256 KB.
- Corpo POST até 2 MB. Até 8 imagens, cada uma até 768 KB e 1,5 MB no total.
- Imagem só entra embutida em base64/data URL. URL externa é recusada, então a API não busca endereço informado pelo chamador.
- Até 60 páginas, 2.000 linhas de tabela/texto simples e 12 colunas por tabela.
- Métodos diferentes de GET/POST/OPTIONS retornam `405`; entrada inválida retorna `400` com `campo`; corpo acima do limite retorna `413`.
- PDF vai com `Cache-Control: private, no-store`. Nome em `arquivo` é sanitizado e sempre termina em `.pdf`.
- Sem `titulo`/`arquivo`, os padrões são genéricos: `Documento` e `documento.pdf`.

## Testes

```bash
node test.js
```

## Licença

MIT — consulte [LICENSE](LICENSE).
