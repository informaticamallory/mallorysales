import { autenticar, revogarSessao, trocarPropriaSenha, usuarioDaRequisicao } from './auth/sessao.js';
import { getPool } from './db/pool.js';
import { exigirAdmin } from './services/acesso.js';
import * as admin from './services/adminCadastrosService.js';
import * as anexos from './services/anexoService.js';
import * as cadastros from './services/cadastroService.js';
import * as clienteCadastro from './services/clienteCadastroService.js';
import * as condicoes from './services/condicaoService.js';
import * as grupos from './services/grupoService.js';
import * as indicadores from './services/indicadoresService.js';
import * as metas from './services/metaService.js';
import * as relatorios from './services/relatorioService.js';
import * as notificacoes from './services/notificacaoService.js';
import * as offline from './services/offlineService.js';
import { visaoPolo } from './services/poloService.js';
import { listasComerciais, opcoesDoPedido } from './services/comercialService.js';
import * as crm from './services/crmService.js';
import * as pedidos from './services/pedidoService.js';
import * as regras from './services/regrasService.js';
import * as roteiro from './services/roteiroService.js';
import * as sap from './services/sapService.js';
import * as sapCadastros from './services/sapCadastrosService.js';
import * as usuarios from './services/usuarioService.js';
import * as importacaoUsuarios from './services/importacaoUsuariosService.js';
import * as importacaoProdutos from './services/importacaoProdutosService.js';
import * as importacaoPrecos from './services/importacaoPrecosService.js';
import { importarClientes } from './services/importacaoClientesService.js';
import * as produtoImagem from './services/produtoImagemService.js';
import { arvoreEquipe, clientesDoRepresentante } from './services/equipeService.js';
import * as perfisAcesso from './services/perfilAcessoService.js';
import * as documentoEmail from './services/documentoEmailService.js';
import { HttpError, notFound, readJson, sendArquivo, sendJson, unauthorized } from './utils/http.js';
import { agendaAtiva } from './config.js';

// Etapa 1: Agenda e Roteiro retirados do fluxo. Os dados ficam no banco; as rotas respondem 410.
const daAgenda = (handler) => async (ctx) => {
  if (!agendaAtiva()) throw new HttpError(410, 'A Agenda e o Roteiro do dia foram retirados do CRM. Registre o atendimento na ficha do cliente.');
  return handler(ctx);
};

// Rotas: [método, padrão, handler, { publica }]. Os grupos nomeados do padrão viram params.
const rotas = [];
const rota = (metodo, padrao, handler, opcoes = {}) =>
  rotas.push({ metodo, regex: new RegExp(`^${padrao}$`), handler, ...opcoes });

// ── Públicas ──────────────────────────────────────────────────────────────
rota('GET', '/api/health', async () => {
  const [[row]] = await getPool().query('SELECT DATABASE() AS banco');
  return [200, { ok: true, banco: row.banco }];
}, { publica: true });

rota('POST', '/api/auth/login', async ({ body }) => {
  const sessao = await autenticar(body.login, body.password ?? body.senha);
  if (!sessao) throw unauthorized('Login ou senha inválidos.');
  return [200, { token: sessao.token, expiraEm: sessao.expiraEm, user: sessao.usuario }];
}, { publica: true, comBody: true });

// ── Sessão ────────────────────────────────────────────────────────────────
rota('GET', '/api/auth/me', async ({ usuario }) => [200, { user: semInternos(usuario) }]);
rota('POST', '/api/auth/trocar-senha', async ({ usuario, body }) => [200, await trocarPropriaSenha(usuario, body)], { comBody: true });
rota('POST', '/api/auth/logout', async ({ usuario }) => {
  await revogarSessao(usuario.sessaoId);
  return [200, { ok: true }];
});

// ── Usuários (admin) ──────────────────────────────────────────────────────
rota('GET', '/api/users', async ({ usuario }) => {
  exigirAdmin(usuario);
  return [200, { users: await usuarios.listarUsuarios() }];
});
rota('POST', '/api/users', async ({ usuario, body }) => {
  exigirAdmin(usuario);
  return [201, { user: await usuarios.criarUsuario(body, usuario) }];
}, { comBody: true });
rota('(?:PUT|PATCH)', '/api/users/(?<id>\\d+)', async ({ usuario, body, params }) => {
  exigirAdmin(usuario);
  return [200, { user: await usuarios.atualizarUsuario(params.id, body, usuario) }];
}, { comBody: true });
// Perfis de acesso e áreas (Admin).
rota('GET', '/api/admin/perfis', async ({ usuario }) => [200, await perfisAcesso.painelPerfis(usuario)]);
rota('POST', '/api/admin/perfis', async ({ usuario, body }) => [201, await perfisAcesso.salvarPerfil(usuario, null, body)], { comBody: true });
rota('(?:PUT|PATCH)', '/api/admin/perfis/(?<id>\\d+)', async ({ usuario, body, params }) =>
  [200, await perfisAcesso.salvarPerfil(usuario, Number(params.id), body)], { comBody: true });
rota('POST', '/api/admin/areas', async ({ usuario, body }) => [201, await perfisAcesso.salvarArea(usuario, null, body)], { comBody: true });
rota('(?:PUT|PATCH)', '/api/admin/areas/(?<id>\\d+)', async ({ usuario, body, params }) =>
  [200, await perfisAcesso.salvarArea(usuario, Number(params.id), body)], { comBody: true });
// Importação da planilha de representantes e gerentes: ?modo=previa (não grava) | aplicar.
rota('POST', '/api/users/importar', async ({ usuario, body, url }) => {
  exigirAdmin(usuario);
  return [200, await importacaoUsuarios.importarUsuarios(usuario, body, url.searchParams.get('modo') === 'aplicar' ? 'aplicar' : 'previa')];
}, { comBody: true });

// ── Etapa 1: cadastros exclusivos do Admin (exigirAdmin em cada serviço) ──
const ENTIDADES_TRILHA = 'perfil_acesso|area|usuario|produto|tabela_preco|preco|ncm|ipi|cbs_ibs|icms|preco_vigencia|grupo_cliente|polo_grupo|cliente_cadastro|notificacao_destinatarios';
rota('GET', `/api/admin/historico/(?<entidade>${ENTIDADES_TRILHA})/(?<id>[0-9]{1,20}|ADM_VENDAS|FINANCEIRO)`, async ({ usuario, params }) =>
  [200, await admin.historicoCadastro(usuario, params.entidade, params.id)]);
// Importação da planilha de cadastro de produtos: ?modo=previa (não grava) | aplicar.
rota('POST', '/api/admin/produtos/importar', async ({ usuario, body, url }) =>
  [200, await importacaoProdutos.importarProdutos(usuario, body, url.searchParams.get('modo') === 'aplicar' ? 'aplicar' : 'previa')], { comBody: true });
// Imagem do produto: o Admin envia/remove; a leitura é pública (a tag <img> não envia token).
rota('PUT', '/api/admin/produtos/(?<id>\\d+)/imagem', async ({ usuario, params, body }) =>
  [200, await produtoImagem.salvarImagemProduto(usuario, params.id, body)], { comBody: true });
rota('DELETE', '/api/admin/produtos/(?<id>\\d+)/imagem', async ({ usuario, params }) =>
  [200, await produtoImagem.removerImagemProduto(usuario, params.id)]);
rota('GET', '/api/produtos/(?<id>\\d+)/imagem', async ({ params, url }) =>
  [200, await produtoImagem.lerImagemProduto(params.id, url.searchParams.get('v'))], { publica: true });
rota('GET', '/api/admin/produtos', async ({ usuario, url }) => [200, await admin.listarProdutos(usuario, url.searchParams)]);
rota('POST', '/api/admin/produtos', async ({ usuario, body }) => [201, await admin.salvarProduto(usuario, null, body)], { comBody: true });
rota('(?:PUT|PATCH)', '/api/admin/produtos/(?<id>\\d+)', async ({ usuario, params, body }) =>
  [200, await admin.salvarProduto(usuario, params.id, body)], { comBody: true });
rota('GET', '/api/admin/tabelas-preco', async ({ usuario }) => [200, await admin.listarTabelasPreco(usuario)]);
rota('POST', '/api/admin/tabelas-preco', async ({ usuario, body }) => [201, await admin.salvarTabelaPreco(usuario, null, body)], { comBody: true });
rota('(?:PUT|PATCH)', '/api/admin/tabelas-preco/(?<id>\\d+)', async ({ usuario, params, body }) =>
  [200, await admin.salvarTabelaPreco(usuario, params.id, body)], { comBody: true });
rota('POST', '/api/admin/precos/importar', async ({ usuario, body, url }) =>
  [200, await importacaoPrecos.importarPrecos(usuario, body, url.searchParams.get('modo') === 'aplicar' ? 'aplicar' : 'previa')], { comBody: true });
rota('POST', '/api/admin/clientes/importar', async ({ usuario, body, url }) =>
  [200, await importarClientes(usuario, body, url.searchParams.get('modo') === 'aplicar' ? 'aplicar' : 'previa')], { comBody: true });
rota('GET', '/api/admin/clientes/(?<id>\\d+)/tabelas-preco', async ({ usuario, params }) => [200, await importacaoPrecos.tabelasDoClienteAdmin(usuario, params.id)]);
rota('GET', '/api/admin/precos/consulta', async ({ usuario, url }) => [200, await admin.consultarPreco(usuario, url.searchParams)]);
rota('(?:PUT|PATCH)', '/api/admin/preco-vigencias/(?<id>\\d+)', async ({ usuario, params, body }) => [200, await admin.alterarPrecoVigencia(usuario, params.id, body)], { comBody: true });
rota('DELETE', '/api/admin/preco-vigencias/(?<id>\\d+)', async ({ usuario, params }) => [200, await admin.excluirPrecoVigencia(usuario, params.id)]);
rota('GET', '/api/admin/tabelas-preco/(?<id>\\d+)/itens', async ({ usuario, params }) => [200, await admin.listarItensTabela(usuario, params.id)]);
rota('PUT', '/api/admin/tabelas-preco/(?<id>\\d+)/itens', async ({ usuario, params, body }) =>
  [200, await admin.salvarItemTabela(usuario, params.id, body)], { comBody: true });
rota('GET', '/api/admin/ncm', async ({ usuario, url }) => [200, await admin.listarNcm(usuario, url.searchParams)]);
rota('POST', '/api/admin/ncm', async ({ usuario, body }) => [201, await admin.salvarNcm(usuario, null, body)], { comBody: true });
rota('(?:PUT|PATCH)', '/api/admin/ncm/(?<codigo>[0-9.]{8,10})', async ({ usuario, params, body }) =>
  [200, await admin.salvarNcm(usuario, params.codigo, body)], { comBody: true });
rota('GET', '/api/admin/ncm/(?<codigo>[0-9.]{8,10})/ipi', async ({ usuario, params }) => [200, await admin.listarIpi(usuario, params.codigo)]);
rota('POST', '/api/admin/ncm/(?<codigo>[0-9.]{8,10})/ipi', async ({ usuario, params, body }) =>
  [201, await admin.criarIpi(usuario, params.codigo, body)], { comBody: true });
rota('(?:PUT|PATCH)', '/api/admin/ipi/(?<id>\\d+)', async ({ usuario, params, body }) => [200, await admin.alterarIpi(usuario, params.id, body)], { comBody: true });
rota('DELETE', '/api/admin/ipi/(?<id>\\d+)', async ({ usuario, params }) => [200, await admin.excluirIpi(usuario, params.id)]);
rota('GET', '/api/admin/cbs-ibs', async ({ usuario, url }) => [200, await admin.listarCbsIbs(usuario, url.searchParams)]);
rota('POST', '/api/admin/cbs-ibs', async ({ usuario, body }) => [201, await admin.criarCbsIbs(usuario, body)], { comBody: true });
rota('(?:PUT|PATCH)', '/api/admin/cbs-ibs/(?<id>\\d+)', async ({ usuario, params, body }) => [200, await admin.alterarCbsIbs(usuario, params.id, body)], { comBody: true });
rota('DELETE', '/api/admin/cbs-ibs/(?<id>\\d+)', async ({ usuario, params }) => [200, await admin.excluirCbsIbs(usuario, params.id)]);
rota('GET', '/api/admin/icms', async ({ usuario, url }) => [200, await admin.listarIcms(usuario, url.searchParams)]);
rota('POST', '/api/admin/icms', async ({ usuario, body }) => [201, await admin.criarIcms(usuario, body)], { comBody: true });
rota('(?:PUT|PATCH)', '/api/admin/icms/(?<id>\\d+)', async ({ usuario, params, body }) => [200, await admin.alterarIcms(usuario, params.id, body)], { comBody: true });
rota('DELETE', '/api/admin/icms/(?<id>\\d+)', async ({ usuario, params }) => [200, await admin.excluirIcms(usuario, params.id)]);
rota('GET', '/api/admin/condicoes-pagamento', async ({ usuario }) => [200, await condicoes.listarCondicoes(usuario)]);
rota('POST', '/api/admin/condicoes-pagamento', async ({ usuario, body }) => [201, await condicoes.criarCondicao(usuario, body)], { comBody: true });
rota('(?:PUT|PATCH)', '/api/admin/condicoes-pagamento/(?<id>\\d+)', async ({ usuario, params, body }) => [200, await condicoes.alterarCondicao(usuario, params.id, body)], { comBody: true });
rota('GET', '/api/admin/tipos-pedido', async ({ usuario }) => [200, await condicoes.listarTiposPedido(usuario)]);
rota('(?:PUT|PATCH)', '/api/admin/tipos-pedido/(?<id>\\d+)', async ({ usuario, params, body }) => [200, await condicoes.alterarCodigoTipoPedido(usuario, params.id, body)], { comBody: true });
rota('GET', '/api/admin/config-repetir', async ({ usuario }) => [200, await condicoes.obterConfigRepetir(usuario)]);
rota('(?:PUT|PATCH)', '/api/admin/config-repetir', async ({ usuario, body }) => [200, await condicoes.salvarConfigRepetir(usuario, body)], { comBody: true });

// ── Dados comerciais ──────────────────────────────────────────────────────
rota('GET', '/api/comercial/listas', async () => [200, await listasComerciais()]);
rota('GET', '/api/comercial/opcoes-pedido', async ({ usuario, url }) =>
  [200, await opcoesDoPedido(usuario, url.searchParams.get('cliente_id'), url.searchParams.get('data'))]);

// ── CRM: carteira, ficha, interações e agenda ──────────────────────────────
rota('GET', '/api/crm/listas', async ({ usuario, url }) => [200, await crm.listasCrm(usuario, { todos: url.searchParams.get('todos') === '1' })]);
rota('POST', '/api/crm/motivos', async ({ usuario, body }) => [201, { motivo: await crm.salvarMotivo(usuario, null, body) }], { comBody: true });
rota('(?:PUT|PATCH)', '/api/crm/motivos/(?<id>\\d+)', async ({ usuario, params, body }) =>
  [200, { motivo: await crm.salvarMotivo(usuario, Number(params.id), body) }], { comBody: true });
rota('POST', '/api/crm/canais', async ({ usuario, body }) => [201, { canal: await crm.salvarCanal(usuario, null, body) }], { comBody: true });
rota('(?:PUT|PATCH)', '/api/crm/canais/(?<codigo>[A-Z0-9_]+)', async ({ usuario, params, body }) =>
  [200, { canal: await crm.salvarCanal(usuario, params.codigo, body) }], { comBody: true });
rota('GET', '/api/carteira', async ({ usuario, url }) => [200, await crm.carteira(usuario, url.searchParams)]);
rota('GET', '/api/carteira/clientes/(?<id>\\d+)', async ({ usuario, params }) => [200, await crm.fichaCliente(usuario, params.id)]);
rota('POST', '/api/carteira/clientes/(?<id>\\d+)/interacoes', async ({ usuario, params, body }) => {
  // Etapa 1: sem Agenda, o atendimento não agenda próximo contato nem conclui retorno.
  if (!agendaAtiva() && (body.proxima_acao || body.concluir_retorno_id)) {
    throw new HttpError(400, 'A Agenda foi retirada do CRM: o atendimento não agenda próximo contato nem conclui retorno.');
  }
  return [201, await crm.registrarInteracao(usuario, params.id, body)];
}, { comBody: true });
rota('GET', '/api/agenda', daAgenda(async ({ usuario, url }) => [200, await crm.agenda(usuario, url.searchParams)]));
rota('POST', '/api/agenda', daAgenda(async ({ usuario, body }) => [201, { retorno: await crm.criarRetorno(usuario, body) }]), { comBody: true });
rota('POST', '/api/agenda/(?<id>\\d+)/reagendar', daAgenda(async ({ usuario, params, body }) =>
  [200, { retorno: await crm.reagendarRetorno(usuario, params.id, body) }]), { comBody: true });
rota('POST', '/api/agenda/(?<id>\\d+)/concluir', daAgenda(async ({ usuario, params, body }) =>
  [200, { retorno: await crm.concluirRetorno(usuario, params.id, body) }]), { comBody: true });
rota('POST', '/api/agenda/(?<id>\\d+)/cancelar', daAgenda(async ({ usuario, params, body }) =>
  [200, { retorno: await crm.cancelarRetorno(usuario, params.id, body) }]), { comBody: true });

// ── Fase 3: roteiro de visitas e atendimento em campo ─────────────────────
// Reagendar e cancelar uma visita usam as rotas da agenda (a visita é um retorno do tipo VISITA).
rota('GET', '/api/roteiro', daAgenda(async ({ usuario, url }) => [200, await roteiro.roteiro(usuario, url.searchParams)]));
rota('POST', '/api/roteiro/visitas', daAgenda(async ({ usuario, body }) => {
  const r = await roteiro.criarVisita(usuario, body);
  return [r.repetido ? 200 : 201, r];
}), { comBody: true });
rota('POST', '/api/roteiro/incluir', daAgenda(async ({ usuario, body }) => [200, await roteiro.incluirNoRoteiro(usuario, body)]), { comBody: true });
rota('PUT', '/api/roteiro/ordem', daAgenda(async ({ usuario, body }) => [200, await roteiro.ordenarRoteiro(usuario, body)]), { comBody: true });
rota('GET', '/api/visitas/(?<id>\\d+)', daAgenda(async ({ usuario, params }) => [200, { visita: await roteiro.obterVisita(usuario, params.id) }]));
rota('POST', '/api/visitas/(?<id>\\d+)/atendimento', daAgenda(async ({ usuario, params, body }) => {
  const r = await roteiro.registrarAtendimento(usuario, params.id, body);
  return [r.repetido ? 200 : 201, r];
}), { comBody: true });

// ── Pedidos ───────────────────────────────────────────────────────────────
rota('GET', '/api/pedidos', async ({ usuario, url }) => [200, await pedidos.listarPedidos(usuario, url.searchParams)]);
rota('GET', '/api/pedidos/filtros', async ({ usuario }) => [200, await pedidos.filtrosPedidos(usuario)]);
rota('POST', '/api/pedidos', async ({ usuario, body }) => {
  const { pedido, repetido, avaliacao } = await pedidos.criarPedido(usuario, body);
  return [repetido ? 200 : 201, { pedido, repetido, avaliacao }];
}, { comBody: true });
rota('POST', '/api/pedidos/avaliar', async ({ usuario, body }) => [200, await pedidos.avaliarPedido(usuario, body)], { comBody: true });
rota('GET', '/api/pedidos/(?<id>\\d+)', async ({ usuario, params }) => [200, { pedido: await pedidos.obterPedido(usuario, params.id) }]);
rota('(?:PUT|PATCH)', '/api/pedidos/(?<id>\\d+)', async ({ usuario, params, body }) =>
  [200, await pedidos.atualizarPedido(usuario, params.id, body)], { comBody: true });
rota('DELETE', '/api/pedidos/(?<id>\\d+)', async ({ usuario, params }) => {
  await pedidos.excluirPedido(usuario, params.id);
  return [200, { ok: true }];
});
rota('POST', '/api/pedidos/(?<id>\\d+)/(?:gerar-carga|enviar)', async ({ usuario, params }) => [200, await sap.enviarPedido(usuario, params.id)]);
rota('POST', '/api/pedidos/(?<id>\\d+)/envio/conferir', async ({ usuario, params, body }) =>
  [200, await sap.conferirEnvio(usuario, params.id, body)], { comBody: true });
rota('POST', '/api/pedidos/(?<id>\\d+)/solicitar-aprovacao', async ({ usuario, params, body }) =>
  [200, await pedidos.solicitarAprovacao(usuario, params.id, body)], { comBody: true });
rota('POST', '/api/pedidos/(?<id>\\d+)/(?<decisao>aprovar|reprovar)', async ({ usuario, params, body }) =>
  [200, await pedidos.decidirAprovacao(usuario, params.id, { ...body, decisao: params.decisao === 'aprovar' ? 'APROVAR' : 'REPROVAR' })], { comBody: true });
rota('POST', '/api/pedidos/(?<id>\\d+)/converter', async ({ usuario, params }) => {
  const r = await pedidos.converterOrcamento(usuario, params.id);
  return [r.repetido ? 200 : 201, r];
});
rota('POST', '/api/pedidos/(?<id>\\d+)/repetir', async ({ usuario, params, body }) => {
  const r = await pedidos.repetirPedido(usuario, params.id, body);
  return [r.repetido ? 200 : 201, r];
}, { comBody: true });
rota('POST', '/api/clientes/(?<id>\\d+)/repetir-ultimo-pedido', async ({ usuario, params, body }) => {
  const r = await pedidos.repetirUltimoPedido(usuario, params.id, body);
  return [r.repetido ? 200 : 201, r];
}, { comBody: true });
rota('POST', '/api/pedidos/(?<id>\\d+)/etapa', async ({ usuario, params, body }) =>
  [200, await pedidos.alterarEtapaOrcamento(usuario, params.id, body)], { comBody: true });
rota('POST', '/api/pedidos/(?<id>\\d+)/cancelar', async ({ usuario, params, body }) =>
  [200, await pedidos.cancelarPedido(usuario, params.id, body)], { comBody: true });
rota('GET', '/api/pedidos/(?<id>\\d+)/pdf', async ({ usuario, params }) => [200, await anexos.pdfPedido(usuario, params.id)]);
rota('POST', '/api/pedidos/(?<id>\\d+)/email', async ({ usuario, params, body }) => {
  const r = await documentoEmail.enviarDocumento(usuario, params.id, body);
  return [r.repetido ? 200 : 201, r];
}, { comBody: true });
rota('GET', '/api/pedidos/(?<id>\\d+)/anexos', async ({ usuario, params }) => [200, await anexos.listarAnexosPedido(usuario, params.id)]);
rota('POST', '/api/pedidos/(?<id>\\d+)/anexar-pdf', async ({ usuario, params, body }) =>
  [200, await anexos.anexarPdfPedido(usuario, params.id, body)], { comBody: true });
rota('GET', '/api/aprovacoes', async ({ usuario, url }) => [200, await pedidos.filaAprovacoes(usuario, url.searchParams)]);

// ── Etapa 4: uso offline (PWA) ─────────────────────────────────────────────
rota('GET', '/api/offline/pacote', async ({ usuario }) => [200, await offline.pacoteOffline(usuario)]);
rota('POST', '/api/offline/pedidos', async ({ usuario, body }) => {
  const r = await offline.sincronizarPedidoOffline(usuario, body);
  return [r.repetido ? 200 : 201, r];
}, { comBody: true });

// ── Etapa 5: metas, indicadores (Dashboard) e relatórios ──────────────────
rota('GET', '/api/indicadores/filtros', async ({ usuario }) => [200, await indicadores.opcoesFiltros(usuario)]);
rota('GET', '/api/indicadores/resumo', async ({ usuario, url }) => [200, await indicadores.resumo(usuario, url.searchParams)]);
rota('GET', '/api/indicadores/pedidos', async ({ usuario, url }) => [200, await indicadores.pedidosPorSituacao(usuario, url.searchParams)]);
rota('GET', '/api/indicadores/clientes', async ({ usuario, url }) => [200, await indicadores.clientes(usuario, url.searchParams)]);
rota('GET', '/api/indicadores/produtos', async ({ usuario, url }) => [200, await indicadores.produtos(usuario, url.searchParams)]);
rota('GET', '/api/metas', async ({ usuario, url }) => [200, await metas.listarMetas(usuario, url.searchParams)]);
rota('POST', '/api/metas', async ({ usuario, body }) => [201, await metas.criarMeta(usuario, body)], { comBody: true });
rota('POST', '/api/metas/lote', async ({ usuario, body }) => [200, await metas.salvarLote(usuario, body)], { comBody: true });
rota('GET', '/api/metas/(?<id>\\d+)', async ({ usuario, params }) => [200, await metas.obterMeta(usuario, params.id)]);
rota('(?:PUT|PATCH)', '/api/metas/(?<id>\\d+)', async ({ usuario, params, body }) => [200, await metas.alterarMeta(usuario, params.id, body)], { comBody: true });
rota('DELETE', '/api/metas/(?<id>\\d+)', async ({ usuario, params }) => [200, await metas.desativarMeta(usuario, params.id)]);
rota('GET', `/api/relatorios/(?<tipo>${relatorios.TIPOS_RELATORIO.join('|')})(?:\\.(?<formato>xlsx|pdf))?`, async ({ usuario, params, url }) => {
  const formato = params.formato ?? url.searchParams.get('formato');
  if (formato) return [200, await relatorios.exportarRelatorio(usuario, params.tipo, formato, url.searchParams)];
  return [200, await relatorios.relatorio(usuario, params.tipo, url.searchParams)];
});

// ── Etapa 2: grupos de clientes, polos, novo cliente e notificações ───────
rota('GET', '/api/equipe/arvore', async ({ usuario, url }) => [200, await arvoreEquipe(usuario, url.searchParams)]);
rota('GET', '/api/equipe/representantes/(?<id>\\d+)/clientes', async ({ usuario, params, url }) =>
  [200, await clientesDoRepresentante(usuario, params.id, url.searchParams)]);
rota('GET', '/api/grupos-clientes/arvore', async ({ usuario, url }) => [200, await grupos.arvore(usuario, url.searchParams)]);
rota('POST', '/api/grupos-clientes', async ({ usuario, body }) => [201, await grupos.criarGrupo(usuario, body)], { comBody: true });
rota('(?:PUT|PATCH)', '/api/grupos-clientes/(?<id>\\d+)', async ({ usuario, params, body }) =>
  [200, await grupos.alterarGrupo(usuario, params.id, body)], { comBody: true });
rota('DELETE', '/api/grupos-clientes/(?<id>\\d+)', async ({ usuario, params }) => [200, await grupos.excluirGrupo(usuario, params.id)]);
rota('PUT', '/api/polos/(?<id>\\d+)/grupo', async ({ usuario, params, body }) => [200, await grupos.vincularPolo(usuario, params.id, body)], { comBody: true });
rota('GET', '/api/polos/(?<id>\\d+)/visao', async ({ usuario, params, url }) => [200, await visaoPolo(usuario, params.id, url.searchParams)]);

rota('POST', '/api/clientes/novo', async ({ usuario, body }) => {
  const r = await clienteCadastro.criarCliente(usuario, body);
  return [r.repetido ? 200 : 201, r];
}, { comBody: true });
rota('GET', '/api/clientes/cadastros', async ({ usuario, url }) => [200, await clienteCadastro.listarCadastros(usuario, url.searchParams)]);
rota('GET', '/api/clientes/(?<id>\\d+)/cadastro', async ({ usuario, params }) => [200, await clienteCadastro.cadastroDoCliente(usuario, params.id)]);
rota('POST', '/api/clientes/(?<id>\\d+)/cadastro/analise', async ({ usuario, params, body }) =>
  [200, await clienteCadastro.analisarCadastro(usuario, params.id, body)], { comBody: true });
rota('POST', '/api/clientes/(?<id>\\d+)/cadastro/devolver', async ({ usuario, params, body }) =>
  [200, await clienteCadastro.devolverParaAnalise(usuario, params.id, body)], { comBody: true });

rota('GET', '/api/admin/notificacoes/destinatarios', async ({ usuario }) => [200, await notificacoes.listarDestinatarios(usuario)]);
rota('PUT', '/api/admin/notificacoes/destinatarios/(?<grupo>ADM_VENDAS|FINANCEIRO)', async ({ usuario, params, body }) =>
  [200, await notificacoes.salvarDestinatarios(usuario, params.grupo, body)], { comBody: true });
rota('GET', '/api/admin/notificacoes/envios', async ({ usuario, url }) => [200, await notificacoes.listarEnvios(usuario, url.searchParams)]);
rota('GET', '/api/admin/notificacoes/envios/(?<id>\\d+)/tentativas', async ({ usuario, params }) =>
  [200, await notificacoes.tentativasDoEnvio(usuario, params.id)]);
rota('POST', '/api/admin/notificacoes/envios/(?<id>\\d+)/reenviar', async ({ usuario, params }) => [200, await notificacoes.reenviar(usuario, params.id)]);
rota('POST', '/api/admin/notificacoes/processar', async ({ usuario }) => {
  exigirAdmin(usuario);
  return [200, await notificacoes.processarPendentes({ usuario })];
});

// ── Anexos do cliente ─────────────────────────────────────────────────────
rota('GET', '/api/clientes/(?<id>\\d+)/anexos', async ({ usuario, params }) => [200, await anexos.listarAnexosCliente(usuario, params.id)]);
rota('POST', '/api/clientes/(?<id>\\d+)/anexos', async ({ usuario, params, body }) =>
  [201, await anexos.anexarArquivo(usuario, params.id, body)], { comBody: true });
rota('GET', '/api/anexos/(?<id>\\d+)/download', async ({ usuario, params }) => [200, await anexos.baixarAnexo(usuario, params.id)]);
rota('DELETE', '/api/anexos/(?<id>\\d+)', async ({ usuario, params }) => [200, await anexos.removerAnexo(usuario, params.id)]);

// ── Regras comerciais ─────────────────────────────────────────────────────
rota('GET', '/api/regras-comerciais', async ({ usuario }) => [200, await regras.listarRegras(usuario)]);
rota('(?:PUT|PATCH)', '/api/regras-comerciais/(?<codigo>[A-Z_]+)', async ({ usuario, params, body }) =>
  [200, { regra: await regras.salvarRegra(usuario, params.codigo, body) }], { comBody: true });
rota('GET', '/api/pedido_itens', async ({ usuario }) => [200, { pedido_itens: await pedidos.listarItensDaCarteira(usuario) }]);

// ── Integração SAP (admin) ────────────────────────────────────────────────
rota('POST', '/api/sap/import-return', async ({ usuario, body }) => {
  exigirAdmin(usuario);
  return [200, await sap.importarRetorno(usuario, body.fileName)];
}, { comBody: true });
rota('POST', '/api/sap/retornos/processar', async ({ usuario }) => {
  exigirAdmin(usuario);
  return [200, await sap.processarRetornos({ usuarioId: usuario.id })];
});
rota('GET', '/api/sap/integracao', async ({ usuario, url }) => [200, await sap.painelIntegracao(usuario, url.searchParams)]);
rota('POST', '/api/sap/retornos/(?<id>\\d+)/conferir', async ({ usuario, params, body }) =>
  [200, await sap.conferirRetorno(usuario, params.id, body)], { comBody: true });

// ── Cargas de cadastros do SAP (admin) ───────────────────────────────────
rota('GET', '/api/sap/cadastros', async ({ usuario, url }) => [200, await sapCadastros.listarCargas(usuario, url.searchParams)]);
rota('GET', '/api/sap/cadastros/cargas/(?<id>\\d+)', async ({ usuario, params }) => [200, await sapCadastros.obterCarga(usuario, Number(params.id))]);
rota('POST', '/api/sap/cadastros/processar', async ({ usuario }) => [200, await sapCadastros.processarPasta(usuario)]);
rota('POST', '/api/sap/cadastros/enviar', async ({ usuario, body }) => [200, await sapCadastros.enviarArquivo(usuario, body)], { comBody: true });
rota('POST', '/api/sap/cadastros/cargas/(?<id>\\d+)/reprocessar', async ({ usuario, params }) =>
  [200, await sapCadastros.reprocessarCarga(usuario, Number(params.id))]);

// ── Cadastros (clientes, contatos, negocios, produtos) ────────────────────
const TABELAS = Object.keys(cadastros.TABELAS).join('|');
rota('GET', '/api/clientes/pesquisa', async ({ usuario, url }) => [200, await cadastros.pesquisarClientes(usuario, url.searchParams)]);
rota('GET', `/api/(?<tabela>${TABELAS})`, async ({ usuario, params, url }) =>
  [200, { [params.tabela]: await cadastros.listar(params.tabela, usuario, url.searchParams) }]);
rota('POST', `/api/(?<tabela>${TABELAS})`, async ({ usuario, params, body }) =>
  // Etapa 2: cliente novo pela rota genérica segue o fluxo de inclusão (situação do cadastro + aviso por e-mail).
  [201, { data: params.tabela === 'clientes'
    ? await clienteCadastro.criarPelaRotaGenerica(usuario, body)
    : await cadastros.criar(params.tabela, usuario, body) }], { comBody: true });
rota('(?:PUT|PATCH)', `/api/(?<tabela>${TABELAS})/(?<id>\\d+)`, async ({ usuario, params, body }) =>
  [200, { item: await cadastros.atualizar(params.tabela, usuario, params.id, body) }], { comBody: true });
rota('DELETE', `/api/(?<tabela>${TABELAS})/(?<id>\\d+)`, async ({ usuario, params }) => {
  await cadastros.excluir(params.tabela, usuario, params.id);
  return [200, { ok: true }];
});

function semInternos({ sessaoId, visaoTotal, isAdmin, isGerente, carteiraIds, ...publico }) {
  return publico;
}

const ROTAS_COM_SENHA_PROVISORIA = new Set(['/api/auth/me', '/api/auth/logout', '/api/auth/trocar-senha']);

export async function dispatch(request, response) {
  if (request.method === 'OPTIONS') return sendJson(response, 204, null);
  const url = new URL(request.url, 'http://localhost');
  const alvo = rotas.find((r) => new RegExp(`^${r.metodo}$`).test(request.method) && r.regex.test(url.pathname));
  if (!alvo) throw notFound('Rota não encontrada');

  const params = url.pathname.match(alvo.regex).groups ?? {};
  const usuario = alvo.publica ? null : await usuarioDaRequisicao(request);
  // Senha provisória: até trocar, só a troca de senha, "quem sou eu" e sair.
  if (usuario?.trocarSenha && !ROTAS_COM_SENHA_PROVISORIA.has(url.pathname)) {
    throw new HttpError(403, 'Troque a senha provisória para continuar.', { codigo: 'TROCAR_SENHA' });
  }
  const body = alvo.comBody ? await readJson(request) : undefined;
  const [status, data] = await alvo.handler({ request, url, params, usuario, body: body ?? {} });
  if (data?.__arquivo) return sendArquivo(response, data);
  return sendJson(response, status, data);
}
