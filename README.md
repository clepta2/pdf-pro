# PDF Pro API

[![Cloudflare Workers](https://img.shields.io/badge/Runtime-Cloudflare%20Workers-F38020.svg)](https://workers.cloudflare.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

API pública de geração de PDF simples e validação de chave NF-e/NFC-e (44 dígitos, dígito verificador módulo 11), em JavaScript rodando como Cloudflare Worker (`worker.js`, sem dependências).

Host público conferido em 2026-12-15: `https://pdf-pro-api.ssharlatublin.workers.dev` (`GET /health` 200 sem chave).

O PDF gerado é texto simples em páginas A4: várias páginas quando o conteúdo não cabe na primeira (38 linhas na primeira página, 42 nas demais, teto de 60 páginas e 2.000 linhas), quebra automática de linha longa e acentos latinos preservados (fonte Helvetica com codificação WinAnsi).

## Acesso e limites (antiabuso)

Sem chave de API: nenhuma chave é exigida nem eleva o limite. Limite por IP de **60 req/min** (janela em memória por isolate; `429` com `Retry-After` ao exceder), corpo POST até 256 KB (`413`), JSON inválido `400`, métodos diferentes de GET/POST/OPTIONS retornam `405`. PDF gerado vai com `Cache-Control: private, no-store`.

O nome do arquivo baixado pode ser informado em `arquivo` e é sanitizado no servidor (só letras, números, ponto, hífen e sublinhado; sempre termina em `.pdf`). Sem `titulo`/`arquivo`, os padrões são genéricos: título `Documento` e arquivo `documento.pdf`.

## Endpoints

| Método | Rota | Descrição |
|---|---|---|
| GET | `/health` (ou `/`) | Saúde e lista de rotas |
| GET | `/api/pdf/gerar.pdf?titulo=&linha=&arquivo=` | Gera PDF (título até 160 caracteres, 1 linha) |
| POST | `/api/pdf/gerar` | Gera PDF com JSON `{ "titulo": "...", "linhas": ["...", "..."], "arquivo": "nome.pdf" }` (até 2.000 linhas, várias páginas A4) |
| GET/POST | `/api/pdf/nfe/validar?chave=` | Valida chave NF-e/NFC-e de 44 dígitos |

Não há rota de DANFE: documento fiscal não é gerado por esta API.

## Exemplos

```bash
curl "https://pdf-pro-api.ssharlatublin.workers.dev/health"
curl "https://pdf-pro-api.ssharlatublin.workers.dev/api/pdf/gerar.pdf?titulo=Recibo&linha=Valor%20recebido" -o documento.pdf
curl -X POST "https://pdf-pro-api.ssharlatublin.workers.dev/api/pdf/gerar" -H "Content-Type: application/json" -d '{"titulo":"Recibo","linhas":["Linha 1","Linha 2"],"arquivo":"recibo.pdf"}' -o recibo.pdf
curl "https://pdf-pro-api.ssharlatublin.workers.dev/api/pdf/nfe/validar?chave=00000000000000000000000000000000000000000000"
```

## Testes

```bash
node test.js
```

## Licença

MIT — consulte [LICENSE](LICENSE) (alinhada ao `license: MIT` do `package.json`).
