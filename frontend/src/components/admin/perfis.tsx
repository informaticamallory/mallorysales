// Aba "Perfis e áreas": perfis de acesso (o que cada usuário pode fazer) e áreas de venda (quem o gerente enxerga).
// O servidor confere tudo; aqui é só a tela do Admin.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import { adminApi, type Area, type PerfilAcesso, rotuloPerfil } from "@/lib/admin";
import { BotaoNovo, Busca, Cabecalho, campo, ErroLinha, IconeAcao, rotulo, Selo, Tabela, td, th, useHistorico } from "./comum";

const TIPOS = [
  { valor: "VENDEDOR", rotulo: "Representante", ajuda: "vê só a própria carteira" },
  { valor: "GERENTE", rotulo: "Comercial", ajuda: "vê a equipe (RESP.) e as áreas dele" },
];

export function AbaPerfis() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-perfis"], queryFn: adminApi.perfis });
  const historico = useHistorico();
  const [perfilForm, setPerfilForm] = useState<Partial<PerfilAcesso> | null>(null);
  const [areaForm, setAreaForm] = useState<{ id?: number; nome: string; ativo: boolean; membros: number[] } | null>(null);
  const permissoes = data?.permissoes ?? [];
  const atualizar = () => {
    qc.invalidateQueries({ queryKey: ["admin-perfis"] });
    qc.invalidateQueries({ queryKey: ["admin-users"] });
  };

  const salvarPerfil = useMutation({
    mutationFn: (p: Partial<PerfilAcesso>) => adminApi.salvarPerfil(p.id ?? null, {
      nome: p.nome, base: p.base, descricao: p.descricao, ativo: p.ativo ?? true, permissoes: p.permissoes ?? [],
    }),
    onSuccess: () => { toast.success("Perfil salvo."); atualizar(); setPerfilForm(null); },
    onError: (e) => { if (!perfilForm) toast.error((e as Error).message); },
  });
  const salvarArea = useMutation({
    mutationFn: (a: NonNullable<typeof areaForm>) => adminApi.salvarArea(a.id ?? null, a),
    onSuccess: () => { toast.success("Área salva."); atualizar(); setAreaForm(null); },
  });

  function alternar(p: PerfilAcesso, chave: string) {
    const lista = p.permissoes.includes(chave) ? p.permissoes.filter((c) => c !== chave) : [...p.permissoes, chave];
    salvarPerfil.mutate({ ...p, permissoes: lista });
  }

  return (
    <div className="space-y-8">
      {error && <ErroLinha mensagem={(error as Error).message} />}
      <section className="space-y-3">
        <Cabecalho
          titulo="Perfis de acesso"
          descricao="O que cada perfil pode fazer. Cada usuário recebe um perfil em Representantes → Editar. Mudanças valem na próxima ação do usuário."
          acao={<BotaoNovo onClick={() => { salvarPerfil.reset(); setPerfilForm({ base: "GERENTE", ativo: true, permissoes: [] }); }}>Novo perfil</BotaoNovo>}
        />
        <Tabela colunas={permissoes.length + 4} vazia={isLoading ? "Carregando..." : (data?.perfis.length ?? 0) === 0 ? "Nenhum perfil." : null}>
          <thead className="bg-muted">
            <tr>
              <th className={th}>Perfil</th>
              {permissoes.map((p) => <th key={p.chave} className={`${th} text-center`} title={p.descricao}>{p.rotulo}</th>)}
              <th className={`${th} text-center`} title="Fixo: só perfis do tipo Admin entram na Administração (cadastros, preços, perfis, notificações). Não é uma permissão marcável.">Acessa a Administração</th>
              <th className={th}>Situação</th>
              <th className={`${th} text-right`}>Ações</th>
            </tr>
          </thead>
          {(data?.perfis.length ?? 0) > 0 && (
            <tbody>
              {data!.perfis.map((p) => (
                <tr key={p.id} className="border-t border-border hover:bg-muted/40">
                  <td className={td}>
                    <div className="font-medium">{p.nome}</div>
                    <div className="text-xs text-muted-foreground">{rotuloPerfil(p.base)} · {p.usuarios} usuário(s)</div>
                  </td>
                  {permissoes.map((perm) => {
                    const aplica = p.base === "ADMIN" || perm.bases.includes(p.base);
                    const marcado = p.base === "ADMIN" || p.permissoes.includes(perm.chave);
                    return (
                      <td key={perm.chave} className={`${td} text-center`}>
                        {aplica ? (
                          <input type="checkbox" className="h-4 w-4 accent-primary" checked={marcado}
                            disabled={p.sistema || salvarPerfil.isPending} aria-label={`${perm.rotulo} — ${p.nome}`}
                            onChange={() => alternar(p, perm.chave)} />
                        ) : <span className="text-xs text-muted-foreground" title="Não se aplica a este tipo">—</span>}
                      </td>
                    );
                  })}
                  <td className={`${td} text-center`} title={p.base === "ADMIN" ? "Tipo Admin: entra na Administração" : "Só o tipo Admin entra na Administração"}>
                    {p.base === "ADMIN"
                      ? <i className="ri-shield-check-fill text-lg text-primary" aria-label="Sim" />
                      : <i className="ri-close-line text-lg text-muted-foreground" aria-label="Não" />}
                  </td>
                  <td className={td}><Selo ativo={p.ativo} /></td>
                  <td className={td}>
                    <div className="flex justify-end gap-1.5">
                      <IconeAcao icone="ri-history-line" titulo="Histórico" onClick={() => historico.abrir({ entidade: "perfil_acesso", id: p.id, titulo: p.nome })} />
                      {!p.sistema && <IconeAcao icone="ri-edit-line" titulo="Editar" onClick={() => { salvarPerfil.reset(); setPerfilForm({ ...p }); }} />}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          )}
        </Tabela>
        <p className="text-xs text-muted-foreground">
          "Ver todas as áreas" mostra as carteiras de todas as áreas (também para um perfil do tipo Representante), sem acesso à Administração.
          O perfil Admin tem todas as permissões e não pode ser alterado. "Acessa a Administração" não é marcável: vem do tipo do perfil
          (só o tipo Admin). Para dar esse acesso a alguém, mude o perfil do usuário para Admin em Representantes → Editar.
        </p>
      </section>

      <section className="space-y-3">
        <Cabecalho
          titulo="Áreas de venda"
          descricao="Quem pertence a cada área. O Comercial (Gerente ou Analista) vê as carteiras dos representantes das áreas dele."
          acao={<BotaoNovo onClick={() => { salvarArea.reset(); setAreaForm({ nome: "", ativo: true, membros: [] }); }}>Nova área</BotaoNovo>}
        />
        {!isLoading && (data?.areas.length ?? 0) === 0 && (
          <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
            Nenhuma área ainda. Crie uma área ou importe a planilha de representantes (a coluna EQUIPE DE VENDAS vira área).
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data?.areas.map((a) => <CartaoArea key={a.id} area={a}
            onEditar={() => { salvarArea.reset(); setAreaForm({ id: a.id, nome: a.nome, ativo: a.ativo, membros: a.membros.map((m) => m.id) }); }}
            onHistorico={() => historico.abrir({ entidade: "area", id: a.id, titulo: a.nome })} />)}
        </div>
      </section>

      {perfilForm && (
        <PerfilModal form={perfilForm} setForm={setPerfilForm} salvando={salvarPerfil.isPending}
          erro={salvarPerfil.error ? (salvarPerfil.error as Error).message : null}
          onSalvar={() => !salvarPerfil.isPending && salvarPerfil.mutate(perfilForm)} />
      )}
      {areaForm && (
        <AreaModal form={areaForm} setForm={setAreaForm} salvando={salvarArea.isPending}
          erro={salvarArea.error ? (salvarArea.error as Error).message : null}
          onSalvar={() => !salvarArea.isPending && salvarArea.mutate(areaForm)} />
      )}
      {historico.modal}
    </div>
  );
}

function CartaoArea({ area, onEditar, onHistorico }: { area: Area; onEditar: () => void; onHistorico: () => void }) {
  const comerciais = area.membros.filter((m) => m.perfil === "GERENTE");
  const reps = area.membros.filter((m) => m.perfil === "VENDEDOR");
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-semibold">{area.nome}</div>
          <div className="text-xs text-muted-foreground">{reps.length} representante(s)</div>
        </div>
        <div className="flex items-center gap-1.5">
          <Selo ativo={area.ativo} sim="Ativa" nao="Inativa" />
          <IconeAcao icone="ri-history-line" titulo="Histórico" onClick={onHistorico} />
          <IconeAcao icone="ri-edit-line" titulo="Editar área" onClick={onEditar} />
        </div>
      </div>
      <div className="mt-3 text-xs">
        <div className="font-medium text-muted-foreground">Gerentes / Analistas</div>
        <div className="mt-1">{comerciais.length ? comerciais.map((c) => `${c.nome}${c.cargo ? ` (${c.cargo})` : ""}`).join(", ") : "Nenhum — ninguém do Comercial vê esta área ainda."}</div>
      </div>
    </div>
  );
}

function PerfilModal({ form, setForm, salvando, erro, onSalvar }: {
  form: Partial<PerfilAcesso>; setForm: (f: Partial<PerfilAcesso> | null) => void; salvando: boolean; erro: string | null; onSalvar: () => void;
}) {
  const set = (p: Partial<PerfilAcesso>) => setForm({ ...form, ...p });
  const faltando = !form.nome?.trim() ? "Informe o nome do perfil." : null;
  return (
    <Modal titulo={form.id ? "Editar perfil" : "Novo perfil"} subtitulo="As permissões são marcadas na tabela" onClose={() => setForm(null)} aviso={erro}
      rodape={<>
        <Botao onClick={() => setForm(null)}>Cancelar</Botao>
        <Botao primario disabled={salvando || Boolean(faltando)} onClick={onSalvar}>{salvando ? "Salvando..." : "Salvar"}</Botao>
      </>}>
      <form onSubmit={(e) => { e.preventDefault(); if (!faltando) onSalvar(); }} className="grid gap-3">
        <label className="block"><span className={rotulo}>Nome *</span>
          <input className={campo} maxLength={60} value={form.nome ?? ""} onChange={(e) => set({ nome: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Tipo</span>
          <select className={campo} value={form.base ?? "GERENTE"} onChange={(e) => set({ base: e.target.value as PerfilAcesso["base"] })}>
            {TIPOS.map((t) => <option key={t.valor} value={t.valor}>{t.rotulo} — {t.ajuda}</option>)}
          </select></label>
        <label className="block"><span className={rotulo}>Descrição</span>
          <input className={campo} maxLength={255} value={form.descricao ?? ""} onChange={(e) => set({ descricao: e.target.value })} /></label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-5 w-5 accent-primary" checked={form.ativo ?? true} onChange={(e) => set({ ativo: e.target.checked })} />
          <span className="text-sm">Perfil ativo</span>
        </label>
        {form.id && <p className="text-xs text-muted-foreground">Mudar o tipo muda o acesso de todos os usuários deste perfil e encerra as sessões abertas deles.</p>}
        {faltando && <p className="text-xs text-muted-foreground">{faltando}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function AreaModal({ form, setForm, salvando, erro, onSalvar }: {
  form: { id?: number; nome: string; ativo: boolean; membros: number[] };
  setForm: (f: { id?: number; nome: string; ativo: boolean; membros: number[] } | null) => void;
  salvando: boolean; erro: string | null; onSalvar: () => void;
}) {
  const { data } = useQuery({ queryKey: ["admin-users"], queryFn: adminApi.usuarios });
  const [busca, setBusca] = useState("");
  const usuarios = useMemo(() => (data?.users ?? []).filter((u) => u.perfil !== "ADMIN"), [data]);
  const marcados = new Set(form.membros);
  const b = busca.trim().toLowerCase();
  const visiveis = usuarios.filter((u) => !b || [u.nome, u.login, u.codigoRepresentanteSap, u.cargo, u.equipeVendas].some((v) => String(v ?? "").toLowerCase().includes(b)));
  const alternar = (id: number) => setForm({ ...form, membros: marcados.has(id) ? form.membros.filter((m) => m !== id) : [...form.membros, id] });
  const grupo = (titulo: string, perfil: string) => {
    const lista = visiveis.filter((u) => u.perfil === perfil);
    return (
      <div>
        <div className="mb-1 text-xs font-medium uppercase text-muted-foreground">{titulo} ({lista.filter((u) => marcados.has(u.id)).length} marcados)</div>
        <div className="max-h-56 space-y-1 overflow-auto rounded-md border border-border p-2">
          {lista.length === 0 && <div className="text-xs text-muted-foreground">Nenhum.</div>}
          {lista.map((u) => (
            <label key={u.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={marcados.has(u.id)} onChange={() => alternar(u.id)} />
              <span>{u.nome}</span>
              <span className="text-xs text-muted-foreground">{[u.codigoRepresentanteSap, u.cargo, u.ativo ? null : "inativo"].filter(Boolean).join(" · ")}</span>
            </label>
          ))}
        </div>
      </div>
    );
  };
  const faltando = !form.nome.trim() ? "Informe o nome da área." : null;
  return (
    <Modal titulo={form.id ? "Editar área" : "Nova área"} subtitulo="Gerentes, Analistas e Representantes da área" onClose={() => setForm(null)} aviso={erro}
      rodape={<>
        <Botao onClick={() => setForm(null)}>Cancelar</Botao>
        <Botao primario disabled={salvando || Boolean(faltando)} onClick={onSalvar}>{salvando ? "Salvando..." : "Salvar"}</Botao>
      </>}>
      <div className="grid gap-3">
        <label className="block"><span className={rotulo}>Nome *</span>
          <input className={campo} maxLength={120} value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} /></label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-5 w-5 accent-primary" checked={form.ativo} onChange={(e) => setForm({ ...form, ativo: e.target.checked })} />
          <span className="text-sm">Área ativa (inativa: o Comercial deixa de ver a área por ela)</span>
        </label>
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar por nome, código, cargo ou equipe" />
        {grupo("Gerentes e Analistas (Comercial)", "GERENTE")}
        {grupo("Representantes", "VENDEDOR")}
        {faltando && <p className="text-xs text-muted-foreground">{faltando}</p>}
      </div>
    </Modal>
  );
}
