/**
 * UM cliente MCP de teste sobre o `createServer` real (`@sbissoli/mcp-tool-tests/cliente`:
 * `tools/list` antes de `tools/call`, JSON no fio, o `Client` do SDK reprovando contra o
 * `outputSchema` LISTADO) — o mesmo caminho para a guarda de cobertura, a reprodução sobre a
 * fixture e a camada ao vivo. Uma tool que responde `isError` LANÇA (`chamarComoCliente`).
 *
 * O servidor é criado na primeira chamada, não na carga deste módulo: a camada ao vivo troca as
 * variáveis do cache (`SIH_DATA_DIR`, `SIH_CUBES_CACHE`) antes de importar o servidor.
 */

import { criarClienteDeTeste } from "@sbissoli/mcp-tool-tests/cliente";
import { createServer } from "../../src/server.js";

const cliente = criarClienteDeTeste({ criarServidor: () => createServer() as never });

export const chamarTool = (nome: string, args: Record<string, unknown>) => cliente.chamarTool(nome, args);
export const nomesDasTools = () => cliente.nomesDasTools();
export const fecharCliente = () => cliente.fechar();
