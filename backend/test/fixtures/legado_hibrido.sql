-- Estrutura da base db_crm como estava em uso em 10/12/2026 (SHOW CREATE TABLE),
-- com dados SINTÉTICOS no mesmo formato (senhas em texto puro, itens nas duas tabelas).
-- Usado pelo teste de migração. Não contém dados reais.
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE `usuarios` (
  `id` int NOT NULL AUTO_INCREMENT,
  `login` varchar(80) COLLATE utf8mb4_unicode_ci NOT NULL,
  `codigo_representante_sap` varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `nome` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL,
  `email` varchar(160) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `senha_hash` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `perfil` enum('VENDEDOR','GERENTE','ADMIN') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'VENDEDOR',
  `ativo` tinyint(1) NOT NULL DEFAULT '1',
  `criado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `login` (`login`),
  UNIQUE KEY `codigo_representante_sap` (`codigo_representante_sap`),
  UNIQUE KEY `email` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tabelas_preco` (
  `id` int NOT NULL AUTO_INCREMENT,
  `nome` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL,
  `vigencia_inicio` date NOT NULL,
  `vigencia_fim` date DEFAULT NULL,
  `ativa` tinyint(1) NOT NULL DEFAULT '1',
  `criado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `clientes` (
  `id` int NOT NULL AUTO_INCREMENT,
  `codigo_sap` varchar(40) COLLATE utf8mb4_unicode_ci NOT NULL,
  `razao_social` varchar(160) COLLATE utf8mb4_unicode_ci NOT NULL,
  `nome_fantasia` varchar(160) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `cnpj` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `endereco` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `cidade` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `uf` char(2) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `telefone` varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `vendedor_id` int DEFAULT NULL,
  `tabela_preco_id` int DEFAULT NULL,
  `limite_credito` decimal(12,2) DEFAULT NULL,
  `ativo` tinyint(1) NOT NULL DEFAULT '1',
  `bloqueado` tinyint(1) NOT NULL DEFAULT '0',
  `criado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `user_id` int DEFAULT NULL,
  `nome` varchar(180) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `documento` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `email` varchar(160) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ativo',
  `observacoes` text COLLATE utf8mb4_unicode_ci,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `inscricao_estadual` varchar(60) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `inscricao_suframa` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `contribuinte_icms` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tipo_tributacao` varchar(60) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `data_fundacao` date DEFAULT NULL,
  `cep` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `rua` varchar(220) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `numero` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `complemento` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `bairro` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `capital_interior` varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `regime_especial` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `substituicao_tributaria` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `atividade_cliente` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `cnae_primario` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `cnae_secundario` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `contato_nome` varchar(180) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `email_xml` varchar(180) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `responsavel_financeiro` varchar(180) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `email_financeiro` varchar(180) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `condicao_pagamento` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `observacoes_financeiro` text COLLATE utf8mb4_unicode_ci,
  `forma_pagamento` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `linha_credito` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `telefone_financeiro` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `responsavel_agendamento` varchar(180) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `email_agendamento` varchar(180) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `telefone_agendamento` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tipo_agendamento` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `paletizado` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `mesmo_endereco_entrega` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `entrega_cep` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `entrega_rua` varchar(220) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `entrega_numero` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `entrega_complemento` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `entrega_bairro` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `entrega_cidade` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `entrega_uf` char(2) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `entrega_capital_interior` varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `data_cadastro` date DEFAULT NULL,
  `vpc` decimal(8,2) DEFAULT NULL,
  `referencia_empresa` varchar(180) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `referencia_contato` varchar(180) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `copiar_destinatarios_email` varchar(10) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `codigo_sap` (`codigo_sap`),
  KEY `fk_clientes_vendedor` (`vendedor_id`),
  KEY `fk_clientes_tabela_preco` (`tabela_preco_id`),
  CONSTRAINT `fk_clientes_tabela_preco` FOREIGN KEY (`tabela_preco_id`) REFERENCES `tabelas_preco` (`id`),
  CONSTRAINT `fk_clientes_vendedor` FOREIGN KEY (`vendedor_id`) REFERENCES `usuarios` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `produtos` (
  `id` int NOT NULL AUTO_INCREMENT,
  `codigo_sap` varchar(40) COLLATE utf8mb4_unicode_ci NOT NULL,
  `descricao` varchar(180) COLLATE utf8mb4_unicode_ci NOT NULL,
  `unidade` varchar(10) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'UN',
  `codigo_barras` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `categoria` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `imagem_url` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `estoque_atual` decimal(12,3) NOT NULL DEFAULT '0.000',
  `estoque_minimo` decimal(12,3) NOT NULL DEFAULT '0.000',
  `ativo` tinyint(1) NOT NULL DEFAULT '1',
  `criado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `user_id` int DEFAULT NULL,
  `sku` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `nome` varchar(180) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `preco` decimal(12,2) NOT NULL DEFAULT '0.00',
  `estoque` int NOT NULL DEFAULT '0',
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `codigo_sap` (`codigo_sap`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tabela_preco_itens` (
  `id` int NOT NULL AUTO_INCREMENT,
  `tabela_preco_id` int NOT NULL,
  `produto_id` int NOT NULL,
  `preco_base` decimal(12,2) NOT NULL,
  `desconto_max_pct` decimal(5,2) NOT NULL DEFAULT '0.00',
  `criado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_tabela_produto` (`tabela_preco_id`,`produto_id`),
  KEY `fk_tpi_produto` (`produto_id`),
  CONSTRAINT `fk_tpi_produto` FOREIGN KEY (`produto_id`) REFERENCES `produtos` (`id`),
  CONSTRAINT `fk_tpi_tabela` FOREIGN KEY (`tabela_preco_id`) REFERENCES `tabelas_preco` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `pedidos` (
  `id` int NOT NULL AUTO_INCREMENT,
  `numero_interno` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  `numero_sap` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `cliente_id` int NOT NULL,
  `vendedor_id` int NOT NULL,
  `codigo_representante_sap` varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tabela_preco_id` int NOT NULL,
  `status` enum('RASCUNHO','PENDENTE_TXT','TXT_GERADO','ENVIADO_SAP','IMPORTADO','ERRO_SAP','CANCELADO') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'RASCUNHO',
  `origem` enum('WEB','OFFLINE','IMPORTADO') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'WEB',
  `condicao_pagamento` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `data_entrega` date DEFAULT NULL,
  `observacao` text COLLATE utf8mb4_unicode_ci,
  `valor_total` decimal(12,2) NOT NULL DEFAULT '0.00',
  `erro_mensagem` text COLLATE utf8mb4_unicode_ci,
  `enviado_sap_em` timestamp NULL DEFAULT NULL,
  `processado_sap_em` timestamp NULL DEFAULT NULL,
  `criado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `user_id` int DEFAULT NULL,
  `total` decimal(12,2) NOT NULL DEFAULT '0.00',
  `observacoes` text COLLATE utf8mb4_unicode_ci,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `data_pedido` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `data_faturamento` date DEFAULT NULL,
  `vendedor` varchar(160) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tipo_pedido` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tipo_frete` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tabela_preco` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `pedido_orcamento` tinyint(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_pedidos_cliente_numero` (`cliente_id`,`numero_interno`),
  KEY `fk_pedidos_tabela` (`tabela_preco_id`),
  KEY `idx_pedidos_vendedor` (`vendedor_id`),
  KEY `idx_pedidos_status` (`status`),
  KEY `idx_pedidos_data_entrega` (`data_entrega`),
  CONSTRAINT `fk_pedidos_cliente` FOREIGN KEY (`cliente_id`) REFERENCES `clientes` (`id`),
  CONSTRAINT `fk_pedidos_tabela` FOREIGN KEY (`tabela_preco_id`) REFERENCES `tabelas_preco` (`id`),
  CONSTRAINT `fk_pedidos_vendedor` FOREIGN KEY (`vendedor_id`) REFERENCES `usuarios` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `pedido_itens` (
  `id` int NOT NULL AUTO_INCREMENT,
  `pedido_id` int NOT NULL,
  `produto_id` int NOT NULL,
  `quantidade` decimal(12,3) NOT NULL,
  `preco_tabela` decimal(12,2) NOT NULL,
  `preco_unitario` decimal(12,2) NOT NULL,
  `desconto_pct` decimal(5,2) NOT NULL DEFAULT '0.00',
  `desconto_valor` decimal(12,2) NOT NULL DEFAULT '0.00',
  `valor_total` decimal(12,2) NOT NULL,
  `observacao_item` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `criado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `atualizado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `fk_pedido_itens_produto` (`produto_id`),
  KEY `idx_pedido_itens_pedido` (`pedido_id`),
  CONSTRAINT `fk_pedido_itens_pedido` FOREIGN KEY (`pedido_id`) REFERENCES `pedidos` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_pedido_itens_produto` FOREIGN KEY (`produto_id`) REFERENCES `produtos` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `itens_pedido` (
  `id` int NOT NULL AUTO_INCREMENT,
  `user_id` int DEFAULT NULL,
  `pedido_id` int NOT NULL,
  `produto_id` int DEFAULT NULL,
  `descricao` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `quantidade` decimal(12,2) NOT NULL DEFAULT '1.00',
  `preco` decimal(12,2) NOT NULL DEFAULT '0.00',
  `subtotal` decimal(12,2) NOT NULL DEFAULT '0.00',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `grupo` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `codigo` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `preco_tabela` decimal(12,2) DEFAULT NULL,
  `preco_unitario` decimal(12,2) DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `integracao_logs` (
  `id` int NOT NULL AUTO_INCREMENT,
  `pedido_id` int DEFAULT NULL,
  `usuario_id` int DEFAULT NULL,
  `direcao` enum('ENVIO','RETORNO') COLLATE utf8mb4_unicode_ci NOT NULL,
  `tipo` enum('PEDIDO_TXT','RETORNO_SAP') COLLATE utf8mb4_unicode_ci NOT NULL,
  `arquivo_nome` varchar(180) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `caminho_arquivo` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `payload_txt` mediumtext COLLATE utf8mb4_unicode_ci,
  `resposta_sap` text COLLATE utf8mb4_unicode_ci,
  `numero_sap` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `resultado` enum('AGUARDANDO','SUCESSO','ERRO') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'AGUARDANDO',
  `status_anterior` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status_novo` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `criado_em` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `fk_integracao_usuario` (`usuario_id`),
  KEY `idx_integracao_pedido` (`pedido_id`),
  KEY `idx_integracao_criado_em` (`criado_em`),
  CONSTRAINT `fk_integracao_pedido` FOREIGN KEY (`pedido_id`) REFERENCES `pedidos` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_integracao_usuario` FOREIGN KEY (`usuario_id`) REFERENCES `usuarios` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `contatos` (
  `id` int NOT NULL AUTO_INCREMENT,
  `user_id` int DEFAULT NULL,
  `cliente_id` int DEFAULT NULL,
  `nome` varchar(180) COLLATE utf8mb4_unicode_ci NOT NULL,
  `cargo` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `email` varchar(160) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `telefone` varchar(40) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `negocios` (
  `id` int NOT NULL AUTO_INCREMENT,
  `user_id` int DEFAULT NULL,
  `cliente_id` int DEFAULT NULL,
  `titulo` varchar(180) COLLATE utf8mb4_unicode_ci NOT NULL,
  `valor` decimal(12,2) NOT NULL DEFAULT '0.00',
  `estagio` varchar(40) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'prospeccao',
  `probabilidade` int NOT NULL DEFAULT '20',
  `proxima_acao` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `data_fechamento` date DEFAULT NULL,
  `observacoes` text COLLATE utf8mb4_unicode_ci,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO usuarios (id, login, codigo_representante_sap, nome, email, senha_hash, perfil, ativo) VALUES
  (1, 'rep_legado', 'RL1', 'Rep Legado', NULL, 'senha-legada-1', 'VENDEDOR', 1),
  (2, 'admin_legado', NULL, 'Admin Legado', NULL, 'senha-legada-2', 'ADMIN', 1),
  (3, 'rep_legado_b', 'RL2', 'Rep Legado B', NULL, 'senha-legada-3', 'VENDEDOR', 1);
INSERT INTO tabelas_preco (id, nome, vigencia_inicio, vigencia_fim, ativa) VALUES (1, 'Tabela Legada', '2026-01-01', '2026-12-31', 1);
INSERT INTO clientes (id, codigo_sap, razao_social, nome, vendedor_id, user_id, tabela_preco_id, status) VALUES
  (1, 'L0001', 'Legado Um Ltda', 'Legado Um Ltda', 1, NULL, 1, 'ativo'),
  (2, 'L0002', 'Legado Dois Ltda', 'Legado Dois Ltda', 1, 2, 1, 'ativo');
INSERT INTO produtos (id, codigo_sap, descricao, nome, sku, categoria, preco, estoque, estoque_atual) VALUES
  (1, 'LP1', 'Produto Legado 1', 'Produto Legado 1', 'LP1', 'GRUPO X', 0, 10, 10),
  (2, 'LP2', 'Produto Legado 2', 'Produto Legado 2', 'LP2', 'GRUPO X', 0, 10, 10),
  (3, 'LP3', 'Produto Legado 3', 'Produto Legado 3', 'LP3', 'GRUPO Y', 0, 10, 10);
INSERT INTO tabela_preco_itens (tabela_preco_id, produto_id, preco_base, desconto_max_pct) VALUES (1, 1, 159.90, 10), (1, 2, 499.90, 6), (1, 3, 289.90, 8);
INSERT INTO pedidos (id, numero_interno, cliente_id, vendedor_id, user_id, tabela_preco_id, status, condicao_pagamento, valor_total, total, data_entrega, criado_em, created_at) VALUES
  (2, '1', 1, 1, 1, 1, 'TXT_GERADO', 'À VISTA', 6937.90, 6937.90, '2026-06-16', '2026-06-01 12:42:05', '2026-06-03 11:09:36'),
  (6, '3', 2, 1, 1, 1, 'TXT_GERADO', 'À VISTA', 1799.30, 1799.30, '2026-06-17', '2026-06-02 09:23:31', '2026-06-03 11:09:36');
INSERT INTO pedidos (id, numero_interno, cliente_id, vendedor_id, user_id, tabela_preco_id, status, condicao_pagamento, valor_total, total, data_pedido, data_faturamento, vendedor, tipo_pedido, tipo_frete, tabela_preco, pedido_orcamento) VALUES
  (8, '2', 2, 2, 2, 1, 'PENDENTE_TXT', '28 DDL', 2399.30, 2399.30, '08/06/2026, 11:22', '2026-06-08', 'RL1 - Rep Legado', '9-Tipo Antigo', 'CIF', 'Tabela Legada', 0);
INSERT INTO pedido_itens (pedido_id, produto_id, quantidade, preco_tabela, preco_unitario, desconto_pct, desconto_valor, valor_total) VALUES
  (2, 1, 8, 159.90, 159.90, 0, 0, 1279.20), (2, 2, 9, 499.90, 499.90, 0, 0, 4499.10), (2, 3, 4, 289.90, 289.90, 0, 0, 1159.60),
  (6, 1, 5, 159.90, 159.90, 0, 0, 799.50), (6, 2, 2, 499.90, 499.90, 0, 0, 999.80);
INSERT INTO itens_pedido (user_id, pedido_id, produto_id, descricao, quantidade, preco, subtotal, grupo, codigo, preco_tabela, preco_unitario) VALUES
  (2, 8, 1, 'Produto Legado 1', 2, 159.90, 319.80, 'GRUPO X', 'LP1', 159.90, 159.90),
  (2, 8, 2, 'Produto Legado 2', 3, 499.90, 1499.70, 'GRUPO X', 'LP2', 499.90, 499.90),
  (2, 8, 3, 'Produto Legado 3', 2, 289.90, 579.80, 'GRUPO Y', 'LP3', 289.90, 289.90);
INSERT INTO integracao_logs (pedido_id, usuario_id, direcao, tipo, arquivo_nome, resultado, status_novo) VALUES
  (2, 2, 'ENVIO', 'PEDIDO_TXT', 'PED_1.txt', 'SUCESSO', 'TXT_GERADO'), (6, 2, 'ENVIO', 'PEDIDO_TXT', 'PED_3.txt', 'SUCESSO', 'TXT_GERADO');
SET FOREIGN_KEY_CHECKS = 1;
