# pdf-pro

API em Cloudflare Worker (JavaScript, ES modules) para geração de documentos
fiscais simplificados e validação de chave de acesso de NF-e/NFC-e.

## O que gera

- **PDF binário** (PDF 1.4) gerado nativamente no Worker, a partir de um título
  informado por parâmetro — base para comprovantes e recibos simples.
- **DANFE simplificada em SVG** a partir da chave de acesso, do emitente e do
  valor total informados.
- **Validação de chave de acesso** de NF-e/NFC-e (44 dígitos, dígito
  verificador módulo 11).

Versão atual do código: `1.0.0` (ver `package.json` e `wrangler.toml`).

## Estado do deployment

> **Sem deployment público confirmado.** Em 2026-12-15, o Worker
> `pdf-pro-api` não foi localizado em nenhuma das contas Cloudflare
> conectadas do mantenedor. Portanto este README **não promete nenhum host
> público**: os exemplos abaixo usam o placeholder `<SEU_HOST>` e só funcionam
> contra uma instância que você mesmo publicar ou que o mantenedor venha a
> confirmar.

## Stack

- Cloudflare Workers (JavaScript, ES modules)
- `worker.js` — entrada HTTP e roteamento
- `pdf-pro.js` — geração de PDF/SVG e validação da chave
- `wrangler.toml` — configuração do Worker (`name = "pdf-pro-api"`,
  `compatibility_date = "2026-10-01"`, sem bindings de KV/R2/D1)

## Endpoints

Todos os endpoints aceitam `GET` (e `OPTIONS` para preflight CORS). Rota
desconhecida retorna `404` em JSON (`{"ok": false, "error": "NOT_FOUND"}`).

| Método | Rota | Parâmetros | Retorno |
| --- | --- | --- | --- |
| GET | `/`, `/health`, `/status`, `/api/pdf/health` | — | JSON com `ok`, `service`, `version`, `status` e lista de rotas |
| GET | `/api/pdf/nfe/validar` (alias `/api/nfe/validar`) | `chave` — chave de acesso de 44 dígitos | JSON com o resultado da validação |
| GET | `/api/pdf/danfe` ou qualquer caminho terminando em `/danfe.svg` | `chave`, `emitente`, `valor` | `image/svg+xml` com a DANFE simplificada |
| GET | `/api/pdf/gerar` ou qualquer caminho terminando em `.pdf` | `titulo` | `application/pdf` com o documento gerado |

Observação: quando um parâmetro é omitido, o código atual usa valores de
exemplo embutidos. Para qualquer uso real, informe sempre todos os parâmetros
e confira o documento gerado antes de utilizá-lo.

## Exemplos (dados sintéticos)

Substitua `<SEU_HOST>` pelo host da sua instância. A chave abaixo é fictícia
(44 zeros) e serve só para ilustrar o formato da chamada.

```bash
# Health
curl "https://<SEU_HOST>/health"

# Validar chave de acesso (sintética)
curl "https://<SEU_HOST>/api/pdf/nfe/validar?chave=00000000000000000000000000000000000000000000"

# DANFE simplificada em SVG (dados fictícios)
curl "https://<SEU_HOST>/api/pdf/danfe.svg?chave=00000000000000000000000000000000000000000000&emitente=EMPRESA%20EXEMPLO%20LTDA&valor=R%24%20100%2C00" -o danfe.svg

# PDF a partir de um título
curl "https://<SEU_HOST>/api/pdf/gerar.pdf?titulo=RECIBO%20DE%20EXEMPLO" -o recibo.pdf
```

## Desenvolvimento local

Requer o Wrangler instalado (não é dependência declarada no `package.json`):

```bash
npx wrangler dev
```

Scripts do `package.json`: `npm test` e `npm run security:check`.

## Segurança

- Valide a entrada antes de chamar a API: chave com exatamente 44 dígitos e
  limites de tamanho para `titulo`, `emitente` e `valor`.
- Não envie dados fiscais reais para uma instância que você não controla ou
  na qual não confia — os parâmetros trafegam na URL.
- O documento gerado é uma representação simplificada e **não substitui** a
  DANFE oficial nem qualquer validação junto à SEFAZ.

## Licença

**Pendente de decisão do titular.** Este repositório ainda não tem arquivo
`LICENSE` (o `package.json` menciona uma licença, mas sem o arquivo
correspondente). Até a licença ser definida e publicada pelo titular, não
presuma permissão de uso, cópia ou redistribuição do código.
