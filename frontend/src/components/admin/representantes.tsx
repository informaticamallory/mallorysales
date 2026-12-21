// Representantes e demais usuários. O representante é um usuário com login: a carteira
// dele é o conjunto de clientes vinculados (clientes.vendedor_id). O Comercial responsável define a
// equipe que o perfil Comercial enxerga.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import { adminApi, type Area, type PerfilAcesso, PERFIS, rotuloPerfil, type Usuario } from "@/lib/admin";
import { ImportarRepresentantes } from "./importar-representantes";
import { BotaoNovo, Busca, Cabecalho, campo, ErroLinha, IconeAcao, rotulo, Selo, Tabela, td, th, useHistorico } from "./comum";

type Form = Partial<Usuario> & { password?: string; confirmar?: string; exigirTroca?: boolean };

export function AbaRepresentantes() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-users"], queryFn: adminApi.usuarios });
  const [busca, setBusca] = useState("");
  // Filtro: "base:VENDEDOR" (tipo) ou "pa:12" (perfil de acesso, ex.: Gerente).
  const [perfil, setPerfil] = useState("base:VENDEDOR");
  const [form, setForm] = useState<Form | null>(null);
  const [importando, setImportando] = useState(false);
  const historico = useHistorico();
  const usuarios = data?.users ?? [];
  const nomePorId = useMemo(() => new Map(usuarios.map((u) => [u.id, u.nome])), [usuarios]);

  const painel = useQuery({ queryKey: ["admin-perfis"], queryFn: adminApi.perfis });
  const perfisDoFiltro = (painel.data?.perfis ?? []).filter((p) => p.ativo);
  const lista = usuarios.filter((u) => {
    if (perfil.startsWith("base:") && u.perfil !== perfil.slice(5)) return false;
    if (perfil.startsWith("pa:") && u.perfilAcessoId !== Number(perfil.slice(3))) return false;
    if (perfil === "sem" && u.perfilAcessoId) return false;
    const b = busca.trim().toLowerCase();
    if (!b) return true;
    return [u.nome, u.login, u.email, u.codigoRepresentanteSap, u.referenciaLandix, u.nomeContato, u.equipeVendas, u.ufRegiao, u.cargo].some((v) => String(v ?? "").toLowerCase().includes(b));
  });

  const salvar = useMutation({
    mutationFn: (f: Form) => adminApi.salvarUsuario(f.id ?? null, {
      login: f.login,
      password: f.password || undefined,
      ...(f.password ? { trocarSenha: f.exigirTroca ?? true } : {}),
      nome: f.nome,
      nomeContato: f.nomeContato ?? "",
      telefone: f.telefone ?? "",
      ufRegiao: f.ufRegiao ?? "",
      email: f.email,
      perfil: f.perfil ?? "VENDEDOR",
      perfilAcessoId: f.perfilAcessoId ?? null,
      ...(f.perfil !== "ADMIN" && f.areaIds ? { areaIds: f.areaIds } : {}),
      codigoRepresentanteSap: f.codigoRepresentanteSap ?? "",
      ativo: f.ativo ?? true,
      gerenteId: f.perfil !== "ADMIN" && f.gerenteId ? Number(f.gerenteId) : null,
    }),
    onSuccess: () => {
      toast.success("Cadastro salvo.");
      qc.invalidateQueries({ queryKey: ["admin-users"] });
      qc.invalidateQueries({ queryKey: ["admin-perfis"] });
      setForm(null);
    },
  });

  return (
    <div className="space-y-4">
      <Cabecalho
        titulo="Representantes e usuários"
        descricao="Dados de acesso, perfil, códigos de referência e o vínculo com o Comercial responsável pela equipe."
        acao={
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setImportando(true)}
              className="flex min-h-10 items-center justify-center gap-2 rounded-md border border-primary px-4 text-sm font-medium text-primary hover:bg-primary/10">
              <i className="ri-file-excel-2-line" /> Importar planilha
            </button>
            <BotaoNovo onClick={() => { salvar.reset(); const pa = perfisDoFiltro.find((p) => `pa:${p.id}` === perfil);
              setForm(pa ? { perfil: pa.base, perfilAcessoId: pa.id, ativo: true } : { perfil: perfil.startsWith("base:") ? perfil.slice(5) : "VENDEDOR", ativo: true }); }}>Novo usuário</BotaoNovo>
          </div>
        }
      />
      <div className="flex flex-col gap-2 sm:flex-row">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar por representação, nome, login, e-mail ou código SAP" />
        <select value={perfil} onChange={(e) => setPerfil(e.target.value)} className={`${campo} sm:w-56`} aria-label="Filtrar por perfil">
          <option value="">Todos os perfis</option>
          <optgroup label="Tipo">
            {PERFIS.map((p) => <option key={p.valor} value={`base:${p.valor}`}>{p.valor === "GERENTE" ? "Comercial (Gerentes e Analistas)" : p.rotulo}</option>)}
          </optgroup>
          {perfisDoFiltro.length > 0 && <optgroup label="Perfil de acesso">
            {perfisDoFiltro.map((p) => <option key={p.id} value={`pa:${p.id}`}>{p.nome}</option>)}
            {usuarios.some((u) => !u.perfilAcessoId) && <option value="sem">Sem perfil de acesso</option>}
          </optgroup>}
        </select>
      </div>
      {error && <ErroLinha mensagem={(error as Error).message} />}
      <Tabela colunas={7} vazia={isLoading ? "Carregando..." : lista.length === 0 ? "Nenhum usuário neste filtro." : null}>
        <thead className="bg-muted">
          <tr>
            <th className={th}>Nome</th><th className={th}>Perfil</th><th className={th}>Código SAP</th>
            <th className={th}>Comercial / equipe</th><th className={th}>Carteira</th><th className={th}>Situação</th><th className={`${th} text-right`}>Ações</th>
          </tr>
        </thead>
        {lista.length > 0 && (
          <tbody>
            {lista.map((u) => (
              <tr key={u.id} className="border-t border-border hover:bg-muted/40">
                <td className={td}>
                  <div className="font-medium">{u.nome}</div>
                  <div className="text-xs text-muted-foreground">{u.login}{u.email ? ` · ${u.email}` : ""}</div>
                  {(u.nomeContato || u.equipeVendas || u.ufRegiao || u.telefone) && (
                    <div className="text-xs text-muted-foreground">{[u.nomeContato, u.equipeVendas, u.ufRegiao, u.telefone].filter(Boolean).join(" · ")}</div>
                  )}
                </td>
                <td className={td}>
                  <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs text-blue-700">{u.perfilAcessoNome ?? rotuloPerfil(u.perfil)}</span>
                  {u.cargo && <div className="mt-1 text-xs text-muted-foreground">{u.cargo}</div>}
                </td>
                <td className={`${td} font-mono text-xs`}>{u.codigoRepresentanteSap ?? "—"}</td>
                <td className={`${td} text-muted-foreground`}>
                  {u.perfil === "GERENTE" && <div>{`${u.equipe ?? 0} na equipe`}</div>}
                  {u.gerenteId ? <div className="text-xs">Resp.: {nomePorId.get(u.gerenteId) ?? "—"}</div> : u.perfil !== "GERENTE" ? "—" : null}
                </td>
                <td className={td}>{u.perfil === "ADMIN" ? "—" : `${u.clientesCarteira ?? 0} cliente(s)`}</td>
                <td className={td}>
                  <Selo ativo={u.ativo} />
                  {u.senhaPendente && <div className="mt-1 text-xs text-amber-700" title="Criado pela importação: defina a senha em Editar para liberar o acesso">Sem senha</div>}
                </td>
                <td className={td}>
                  <div className="flex justify-end gap-1.5">
                    <IconeAcao icone="ri-history-line" titulo="Histórico de alterações" onClick={() => historico.abrir({ entidade: "usuario", id: u.id, titulo: u.nome })} />
                    <IconeAcao icone="ri-edit-line" titulo="Editar" onClick={() => { salvar.reset(); setForm({ ...u }); }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        )}
      </Tabela>
      <p className="text-xs text-muted-foreground">
        A carteira de cada representante é alterada no cadastro do cliente.
      </p>
      {importando && <ImportarRepresentantes onClose={() => setImportando(false)} />}

      {form && (
        <UsuarioModal
          form={form}
          setForm={setForm}
          comerciais={usuarios.filter((u) => u.perfil === "GERENTE" && u.ativo && u.id !== form.id)}
          perfis={(painel.data?.perfis ?? []).filter((p) => p.ativo || p.id === form.perfilAcessoId)}
          areas={painel.data?.areas ?? []}
          salvando={salvar.isPending}
          erro={salvar.error ? (salvar.error as Error).message : null}
          onSalvar={() => !salvar.isPending && salvar.mutate(form)}
        />
      )}
      {historico.modal}
    </div>
  );
}

function UsuarioModal({ form, setForm, comerciais, perfis, areas, salvando, erro, onSalvar }: {
  form: Form; setForm: (f: Form | null) => void; comerciais: Usuario[]; perfis: PerfilAcesso[]; areas: Area[];
  salvando: boolean; erro: string | null; onSalvar: () => void;
}) {
  const set = (p: Partial<Form>) => setForm({ ...form, ...p });
  const representante = (form.perfil ?? "VENDEDOR") === "VENDEDOR";
  const senhasConferem = !form.password || form.password === (form.confirmar ?? "");
  const faltando = !form.nome?.trim() ? (representante ? "Informe o nome da representação." : "Informe o nome.")
    : representante && !form.nomeContato?.trim() ? "Informe o nome do representante."
    : !form.login?.trim() ? "Informe o login."
    : !form.id && !form.password ? "Informe a senha."
    : !senhasConferem ? "As senhas não conferem."
    : null;
  const comResponsavel = form.perfil === "VENDEDOR" || form.perfil === "GERENTE";
  const secao = (icone: string, titulo: string) => (
    <h3 className="flex items-center gap-2 border-t border-border pt-4 text-sm font-semibold sm:col-span-2 first:border-t-0 first:pt-0"><i className={icone} />{titulo}</h3>
  );
  return (
    <Modal titulo={form.id ? (representante ? "Editar representante" : "Editar usuário") : (representante ? "Novo representante" : "Novo usuário")}
      subtitulo={form.id ? form.nome : "Dados, acesso ao CRM e equipe"} onClose={() => setForm(null)}
      aviso={erro}
      rodape={<>
        <Botao onClick={() => setForm(null)}>Cancelar</Botao>
        <Botao primario disabled={salvando || Boolean(faltando)} onClick={onSalvar}>{salvando ? "Salvando..." : "Salvar"}</Botao>
      </>}>
      <form onSubmit={(e) => { e.preventDefault(); if (!faltando) onSalvar(); }} className="grid gap-3 sm:grid-cols-2">
        {secao("ri-building-line", representante ? "1. Representação" : "1. Dados")}
        <label className="block sm:col-span-2"><span className={rotulo}>{representante ? "Nome da representação (empresa) *" : "Nome *"}</span>
          <input className={campo} required value={form.nome ?? ""} onChange={(e) => set({ nome: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>{representante ? "Nome do representante (pessoa) *" : "Nome da pessoa"}</span>
          <input className={campo} value={form.nomeContato ?? ""} onChange={(e) => set({ nomeContato: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>UF / região</span>
          <input className={campo} value={form.ufRegiao ?? ""} onChange={(e) => set({ ufRegiao: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>E-mail</span>
          <input className={campo} type="email" value={form.email ?? ""} onChange={(e) => set({ email: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Telefone / WhatsApp</span>
          <input className={campo} inputMode="tel" value={form.telefone ?? ""} onChange={(e) => set({ telefone: e.target.value })} /></label>
        {(form.equipes?.length ?? 0) > 0 && (
          <div className="sm:col-span-2"><span className={rotulo}>Equipes deste gerente</span>
            <div className="flex flex-wrap gap-2">
              {form.equipes!.map((e) => (
                <span key={e.codigo} className="rounded-full bg-primary-50 px-2.5 py-1 text-xs text-primary-700">
                  {[e.codigo, e.nome].filter(Boolean).join(" · ")} · {e.representantes} representante(s)
                </span>
              ))}
            </div>
          </div>
        )}

        {secao("ri-lock-line", "2. Acesso ao CRM")}
        <label className="block sm:col-span-2"><span className={rotulo}>Login (usuário) *</span>
          <input className={campo} required autoComplete="off" value={form.login ?? ""} onChange={(e) => set({ login: e.target.value })} /></label>
        <p className="rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-900 sm:col-span-2 dark:bg-sky-950/40 dark:text-sky-200">
          <i className="ri-information-line mr-1" />
          {representante ? "O representante" : "O usuário"} entra no CRM com o <b>login</b> ({form.login?.trim() || "login"})
          {form.email?.trim() ? <> <b>ou</b> com o <b>e-mail</b> ({form.email.trim()})</> : " (com e-mail cadastrado, pode entrar também pelo e-mail)"}, sempre com a senha.
        </p>
        <label className="block"><span className={rotulo}>{form.senhaPendente ? "Senha (defina para liberar o acesso)" : form.id ? "Nova senha (opcional)" : "Senha *"}</span>
          <input className={campo} type="password" autoComplete="new-password" value={form.password ?? ""} onChange={(e) => set({ password: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Confirmar senha{form.password ? " *" : ""}</span>
          <input className={campo} type="password" autoComplete="new-password" value={form.confirmar ?? ""} disabled={!form.password} onChange={(e) => set({ confirmar: e.target.value })} />
          {form.password && form.confirmar ? (
            <span className={`mt-1 block text-xs ${senhasConferem ? "text-emerald-600" : "text-rose-600"}`}>{senhasConferem ? "As senhas conferem." : "As senhas não conferem."}</span>
          ) : null}</label>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm sm:col-span-2">
          {form.password && (
            <label className="flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={form.exigirTroca ?? true} onChange={(e) => set({ exigirTroca: e.target.checked })} />
              Exigir troca da senha no primeiro acesso
            </label>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={form.ativo ?? true} onChange={(e) => set({ ativo: e.target.checked })} />
            Usuário ativo
          </label>
        </div>

        {secao("ri-team-line", "3. Perfil e equipe")}
        <label className="block"><span className={rotulo}>Perfil de acesso</span>
          {perfis.length ? (
            <select className={campo} value={form.perfilAcessoId ?? ""} onChange={(e) => {
              const p = perfis.find((x) => x.id === Number(e.target.value));
              set(p ? { perfilAcessoId: p.id, perfil: p.base } : { perfilAcessoId: null });
            }}>
              <option value="">{`Padrão do tipo (${rotuloPerfil(form.perfil ?? "VENDEDOR")})`}</option>
              {perfis.map((p) => <option key={p.id} value={p.id}>{p.nome} — {rotuloPerfil(p.base)}</option>)}
            </select>
          ) : (
            <select className={campo} value={form.perfil ?? "VENDEDOR"} onChange={(e) => set({ perfil: e.target.value })}>
              {PERFIS.map((p) => <option key={p.valor} value={p.valor}>{p.rotulo}</option>)}
            </select>
          )}</label>
        <div className="block sm:col-span-2"><span className={rotulo}>{representante ? "Gerente responsável" : "Responsável (Gerente/Analista)"}</span>
          {comResponsavel
            ? <SeletorResponsavel comerciais={comerciais} areaIds={form.areaIds ?? []} valor={form.gerenteId ?? null} onChange={(id) => set({ gerenteId: id })} />
            : <p className="text-xs text-muted-foreground">Não se aplica ao Admin.</p>}
        </div>
        {form.perfil !== "ADMIN" && (
          <div className="sm:col-span-2">
            <span className={rotulo}>{form.perfil === "GERENTE" ? "Áreas (vê as carteiras destas áreas)" : "Área / equipe do representante"}</span>
            {areas.length === 0
              ? <p className="text-xs text-muted-foreground">Nenhuma área cadastrada. Crie em Administração → Perfis e áreas.</p>
              : <SeletorAreas areas={areas} valor={form.areaIds ?? []} onChange={(ids) => set({ areaIds: ids })} />}
          </div>
        )}

        {secao("ri-links-line", "4. Código SAP")}
        <label className="block"><span className={rotulo}>Código do representante no SAP</span>
          <input className={campo} value={form.codigoRepresentanteSap ?? ""} onChange={(e) => set({ codigoRepresentanteSap: e.target.value })} /></label>
        <p className="self-end pb-2 text-xs text-muted-foreground">É a coluna "Eqp. Vendas" dos clientes: liga o representante à carteira dele.</p>

        <p className="border-t border-border pt-3 text-xs text-muted-foreground sm:col-span-2">
          {form.cargo ? `Cargo na planilha: ${form.cargo}. ` : ""}
          O responsável vê a carteira deste usuário e decide as aprovações dos pedidos dele. Trocar a senha, o perfil ou
          desativar o usuário encerra as sessões abertas dele.
        </p>
        {faltando && <p className="text-xs text-rose-600 sm:col-span-2">{faltando}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

// Áreas escolhidas viram etiquetas; as outras aparecem só ao digitar (em vez da lista inteira de uma vez).
function SeletorAreas({ areas, valor, onChange }: { areas: Area[]; valor: number[]; onChange: (ids: number[]) => void }) {
  const [busca, setBusca] = useState("");
  const normal = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const escolhidas = areas.filter((a) => valor.includes(a.id));
  const termo = normal(busca.trim());
  const sugestoes = termo ? areas.filter((a) => !valor.includes(a.id) && normal(a.nome).includes(termo)).slice(0, 8) : [];
  return (
    <div className="rounded-md border border-border">
      <div className="flex flex-wrap items-center gap-1.5 p-1.5">
        {escolhidas.map((a) => (
          <span key={a.id} className="flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs text-primary">
            {a.nome}{a.ativo ? "" : " (inativa)"}
            <button type="button" aria-label={`Tirar ${a.nome}`} onClick={() => onChange(valor.filter((id) => id !== a.id))} className="hover:text-rose-600"><i className="ri-close-line" /></button>
          </span>
        ))}
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={escolhidas.length ? "Adicionar área…" : "Buscar área…"}
          className="min-w-[10rem] flex-1 bg-transparent px-1.5 py-1 text-sm outline-none" />
      </div>
      {sugestoes.length > 0 && (
        <div className="max-h-48 overflow-auto border-t border-border p-1">
          {sugestoes.map((a) => (
            <button type="button" key={a.id} onClick={() => { onChange([...valor, a.id]); setBusca(""); }}
              className="block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted">{a.nome}{a.ativo ? "" : " (inativa)"}</button>
          ))}
        </div>
      )}
      {termo && sugestoes.length === 0 && <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">Nenhuma área encontrada.</p>}
    </div>
  );
}

// Busca por nome, código, cargo ou equipe. Quem divide uma área com o usuário aparece primeiro, como sugestão.
export function SeletorResponsavel({ comerciais, areaIds, valor, onChange, rotuloLista = "gerente(s)/analista(s)", vazio = "Nenhum Gerente ou Analista ativo cadastrado." }: {
  comerciais: Usuario[]; areaIds: number[]; valor: number | null; onChange: (id: number | null) => void; rotuloLista?: string; vazio?: string;
}) {
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState(false);
  const atual = comerciais.find((g) => g.id === valor) ?? null;
  const normal = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const daArea = (g: Usuario) => (g.areaIds ?? []).some((a) => areaIds.includes(a));
  const lista = useMemo(() => {
    const termo = normal(busca.trim());
    return comerciais
      .filter((g) => !termo || normal([g.nome, g.nomeContato, g.codigoRepresentanteSap, g.cargo, g.equipeVendas, g.login].filter(Boolean).join(" ")).includes(termo))
      .sort((a, b) => Number(daArea(b)) - Number(daArea(a)) || a.nome.localeCompare(b.nome));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comerciais, busca, areaIds]);
  const descricao = (g: Usuario) => [g.cargo, g.codigoRepresentanteSap, g.equipeVendas].filter(Boolean).join(" · ");

  if (atual && !aberto) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{atual.nomeContato || atual.nome}</div>
          <div className="truncate text-xs text-muted-foreground">{descricao(atual) || atual.nome}</div>
        </div>
        <div className="flex shrink-0 gap-1">
          <Botao onClick={() => setAberto(true)}>Trocar</Botao>
          <Botao onClick={() => onChange(null)}>Remover</Botao>
        </div>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-border">
      <input className={`${campo} rounded-b-none border-0 border-b`} autoFocus={aberto} placeholder={`Buscar entre ${comerciais.length} ${rotuloLista}: nome, código, equipe...`}
        value={busca} onChange={(e) => setBusca(e.target.value)} />
      <div className="max-h-48 overflow-auto p-1">
        {lista.length === 0 && <p className="px-2 py-3 text-xs text-muted-foreground">{comerciais.length ? "Ninguém encontrado." : vazio}</p>}
        {lista.map((g) => (
          <button type="button" key={g.id} onClick={() => { onChange(g.id); setAberto(false); setBusca(""); }}
            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-muted ${g.id === valor ? "bg-primary-50" : ""}`}>
            <span className="min-w-0">
              <span className="block truncate text-sm">{g.nomeContato || g.nome}</span>
              <span className="block truncate text-xs text-muted-foreground">{descricao(g) || g.nome}</span>
            </span>
            {daArea(g) && areaIds.length > 0 && <span className="shrink-0 rounded-full bg-primary-100 px-2 py-0.5 text-[11px] text-primary-700">mesma área</span>}
          </button>
        ))}
      </div>
      {aberto && <div className="border-t border-border p-1 text-right"><Botao onClick={() => { setAberto(false); setBusca(""); }}>Cancelar</Botao></div>}
    </div>
  );
}
