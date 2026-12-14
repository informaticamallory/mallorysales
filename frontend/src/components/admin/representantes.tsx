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

type Form = Partial<Usuario> & { password?: string };

export function AbaRepresentantes() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-users"], queryFn: adminApi.usuarios });
  const [busca, setBusca] = useState("");
  const [perfil, setPerfil] = useState("VENDEDOR");
  const [form, setForm] = useState<Form | null>(null);
  const [importando, setImportando] = useState(false);
  const historico = useHistorico();
  const usuarios = data?.users ?? [];
  const nomePorId = useMemo(() => new Map(usuarios.map((u) => [u.id, u.nome])), [usuarios]);

  const lista = usuarios.filter((u) => {
    if (perfil && u.perfil !== perfil) return false;
    const b = busca.trim().toLowerCase();
    if (!b) return true;
    return [u.nome, u.login, u.email, u.codigoRepresentanteSap, u.referenciaLandix, u.nomeContato, u.equipeVendas, u.ufRegiao, u.cargo].some((v) => String(v ?? "").toLowerCase().includes(b));
  });

  const salvar = useMutation({
    mutationFn: (f: Form) => adminApi.salvarUsuario(f.id ?? null, {
      login: f.login,
      password: f.password || undefined,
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
  const painel = useQuery({ queryKey: ["admin-perfis"], queryFn: adminApi.perfis });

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
            <BotaoNovo onClick={() => { salvar.reset(); setForm({ perfil: perfil || "VENDEDOR", ativo: true }); }}>Novo usuário</BotaoNovo>
          </div>
        }
      />
      <div className="flex flex-col gap-2 sm:flex-row">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar por nome, login, e-mail, código SAP ou LANDIX" />
        <select value={perfil} onChange={(e) => setPerfil(e.target.value)} className={`${campo} sm:w-56`} aria-label="Filtrar por perfil">
          <option value="">Todos os perfis</option>
          {PERFIS.map((p) => <option key={p.valor} value={p.valor}>{p.rotulo}</option>)}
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
          <input className={campo} type="password" autoComplete="new-password" value={form.password ?? ""} onChange={(e) => set({ password: e.target.value })} /></label>
        <label className="block sm:col-span-2"><span className={rotulo}>E-mail</span>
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
        <label className="block"><span className={rotulo}>Responsável (Gerente/Analista)</span>
          <select className={campo} disabled={!comResponsavel} value={comResponsavel ? form.gerenteId ?? "" : ""} onChange={(e) => set({ gerenteId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">{comResponsavel ? "Sem responsável" : "Não se aplica ao Admin"}</option>
            {comerciais.map((g) => <option key={g.id} value={g.id}>{g.nome}</option>)}
          </select></label>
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
