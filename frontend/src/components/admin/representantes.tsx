// Representantes (LANDIX) e demais usuários. O representante é um usuário com login: a carteira
// dele é o conjunto de clientes vinculados (clientes.vendedor_id). O Comercial responsável define a
// equipe que o perfil Comercial enxerga.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import { adminApi, type Area, type PerfilAcesso, PERFIS, rotuloPerfil, type Usuario } from "@/lib/admin";
import { ImportarRepresentantes } from "./importar-representantes";
import { BotaoNovo, Busca, Cabecalho, campo, ErroLinha, IconeAcao, rotulo, Selo, Tabela, td, th, useHistorico } from "./comum";

type Form = Partial<Usuario> & { password?: string; exigirTroca?: boolean };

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
      email: f.email,
      perfil: f.perfil ?? "VENDEDOR",
      perfilAcessoId: f.perfilAcessoId ?? null,
      ...(f.perfil !== "ADMIN" && f.areaIds ? { areaIds: f.areaIds } : {}),
      codigoRepresentanteSap: f.codigoRepresentanteSap ?? "",
      referenciaLandix: f.referenciaLandix ?? "",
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
        titulo="Representantes (LANDIX) e usuários"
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
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar por nome, login, e-mail, código SAP ou LANDIX" />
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
      <Tabela colunas={8} vazia={isLoading ? "Carregando..." : lista.length === 0 ? "Nenhum usuário neste filtro." : null}>
        <thead className="bg-muted">
          <tr>
            <th className={th}>Nome</th><th className={th}>Perfil</th><th className={th}>Código SAP</th><th className={th}>Ref. LANDIX</th>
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
                <td className={`${td} font-mono text-xs`}>{u.referenciaLandix ?? "—"}</td>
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
        A integração direta com o LANDIX ainda não foi definida: use "Importar planilha" ou informe a referência LANDIX aqui.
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
  const areaIds = new Set(form.areaIds ?? []);
  const alternarArea = (id: number) => set({ areaIds: areaIds.has(id) ? [...areaIds].filter((a) => a !== id) : [...areaIds, id] });
  const faltando = !form.nome?.trim() ? "Informe o nome." : !form.login?.trim() ? "Informe o login." : !form.id && !form.password ? "Informe a senha inicial." : null;
  const comResponsavel = form.perfil === "VENDEDOR" || form.perfil === "GERENTE";
  return (
    <Modal titulo={form.id ? "Editar usuário" : "Novo usuário"} subtitulo={form.id ? form.nome : "Acesso ao CRM e perfil"} onClose={() => setForm(null)}
      aviso={erro}
      rodape={<>
        <Botao onClick={() => setForm(null)}>Cancelar</Botao>
        <Botao primario disabled={salvando || Boolean(faltando)} onClick={onSalvar}>{salvando ? "Salvando..." : "Salvar"}</Botao>
      </>}>
      <form onSubmit={(e) => { e.preventDefault(); if (!faltando) onSalvar(); }} className="grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2"><span className={rotulo}>Nome *</span>
          <input className={campo} required value={form.nome ?? ""} onChange={(e) => set({ nome: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Login *</span>
          <input className={campo} required autoComplete="off" value={form.login ?? ""} onChange={(e) => set({ login: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>{form.senhaPendente ? "Senha (defina para liberar o acesso)" : form.id ? "Nova senha (opcional)" : "Senha inicial *"}</span>
          <input className={campo} type="password" autoComplete="new-password" value={form.password ?? ""} onChange={(e) => set({ password: e.target.value })} />
          {form.password && (
            <span className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={form.exigirTroca ?? true} onChange={(e) => set({ exigirTroca: e.target.checked })} />
              Senha provisória: exigir troca no primeiro acesso
            </span>
          )}</label>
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
        <label className="block sm:col-span-2"><span className={rotulo}>E-mail (também serve para entrar)</span>
          <input className={campo} type="email" value={form.email ?? ""} onChange={(e) => set({ email: e.target.value })} /></label>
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
        <div className="block sm:col-span-2"><span className={rotulo}>Responsável (Gerente/Analista)</span>
          {comResponsavel
            ? <SeletorResponsavel comerciais={comerciais} areaIds={form.areaIds ?? []} valor={form.gerenteId ?? null} onChange={(id) => set({ gerenteId: id })} />
            : <p className="text-xs text-muted-foreground">Não se aplica ao Admin.</p>}
        </div>
        <label className="block"><span className={rotulo}>Código do representante (SAP)</span>
          <input className={campo} value={form.codigoRepresentanteSap ?? ""} onChange={(e) => set({ codigoRepresentanteSap: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Referência LANDIX</span>
          <input className={campo} maxLength={40} value={form.referenciaLandix ?? ""} onChange={(e) => set({ referenciaLandix: e.target.value })} /></label>
        {form.perfil !== "ADMIN" && (
          <div className="sm:col-span-2">
            <span className={rotulo}>Áreas {form.perfil === "GERENTE" ? "(vê as carteiras destas áreas)" : "(áreas a que o representante pertence)"}</span>
            {areas.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nenhuma área cadastrada. Crie em Administração → Perfis e áreas.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {areas.map((a) => (
                  <label key={a.id} className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${areaIds.has(a.id) ? "border-primary bg-primary/10 text-primary" : "border-border"}`}>
                    <input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={areaIds.has(a.id)} onChange={() => alternarArea(a.id)} />
                    {a.nome}{a.ativo ? "" : " (inativa)"}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        <label className="flex items-center gap-2 sm:col-span-2">
          <input type="checkbox" className="h-5 w-5 accent-primary" checked={form.ativo ?? true} onChange={(e) => set({ ativo: e.target.checked })} />
          <span className="text-sm">Usuário ativo</span>
        </label>
        <p className="text-xs text-muted-foreground sm:col-span-2">
          {form.cargo ? `Cargo na planilha: ${form.cargo}. ` : ""}
          O responsável vê a carteira deste usuário e decide as aprovações dos pedidos dele; o Gerente também vê a equipe dos Analistas ligados a ele. Trocar a senha, o perfil ou
          desativar o usuário encerra as sessões abertas dele.
        </p>
        {faltando && <p className="text-xs text-muted-foreground sm:col-span-2">{faltando}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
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
