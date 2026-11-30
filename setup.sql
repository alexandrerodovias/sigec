-- =====================================================================
-- SIGEC — Sistema de Gestão de Eventos de Campo
-- Script de instalação do banco (Supabase)
-- Cole tudo no SQL Editor do Supabase e clique em RUN. Pode rodar de novo
-- sem perder dados (ele só cria o que ainda não existe).
-- =====================================================================

-- ---------- Perfis (um por usuário) ----------
create table if not exists public.perfis (
  id         uuid primary key references auth.users(id) on delete cascade,
  nome       text not null,
  usuario    text not null unique,
  perfil     text not null default 'operador'
             check (perfil in ('admin','escritorio','tecnico','operador')),
  equipe     text,
  ativo      boolean not null default false,
  criado_em  timestamptz not null default now()
);

-- ---------- Catálogo: seções > subseções > serviços, tipos padronizados, rodovias ----------
create table if not exists public.tipos_servico (
  codigo  integer primary key,
  nome    text not null unique,
  ativo   boolean not null default true
);
create table if not exists public.rodovias (
  id     serial primary key,
  nome   text not null unique,
  ativo  boolean not null default true,
  ordem  integer not null default 0
);
create table if not exists public.secoes (
  id        serial primary key,
  codigo    integer not null unique,
  nome      text not null unique,
  descricao text,
  ativo     boolean not null default true,
  ordem     integer not null default 0
);
create table if not exists public.subsecoes (
  id       serial primary key,
  secao_id integer not null references public.secoes(id) on delete cascade,
  nome     text not null,
  unidade  text not null default 'un',
  ativo    boolean not null default true,
  ordem    integer not null default 0,
  unique (secao_id, nome)
);
create table if not exists public.subsecao_servicos (
  id          serial primary key,
  subsecao_id integer not null references public.subsecoes(id) on delete cascade,
  nome        text not null,
  tipo_codigo integer not null references public.tipos_servico(codigo),
  ativo       boolean not null default true,
  ordem       integer not null default 0,
  unique (subsecao_id, nome)
);

-- ---------- Eventos (a programação) ----------
create table if not exists public.eventos (
  id                  bigserial primary key,
  rodovia             text not null,
  km_ini              numeric(9,3) not null,
  km_fim              numeric(9,3),
  lado                text,
  secao_id            integer references public.secoes(id),
  subsecao_id         integer references public.subsecoes(id),
  servico_id          integer references public.subsecao_servicos(id),
  tipo_codigo         integer references public.tipos_servico(codigo),
  secao               text not null,
  subsecao            text not null,
  servico             text not null,
  quantidade          numeric(12,2),
  unidade             text,
  qtd_executada       numeric(12,2),
  criticidade         text not null default 'media'
                      check (criticidade in ('baixa','media','alta','critica')),
  prazo               date,
  descricao           text,
  operador_id         uuid references public.perfis(id),
  equipe              text,
  status              text not null default 'programado'
                      check (status in ('programado','recebido','executado','devolvido','concluido','cancelado')),
  criado_por          uuid references public.perfis(id) default auth.uid(),
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now(),
  recebido_em         timestamptz,
  executado_em        timestamptz,
  executado_por       uuid references public.perfis(id),
  obs_execucao        text,
  exec_lat            double precision,
  exec_lon            double precision,
  validado_em         timestamptz,
  validado_por        uuid references public.perfis(id),
  devolvido_em        timestamptz,
  motivo_devolucao    text,
  cancelado_em        timestamptz,
  motivo_cancelamento text
);
create index if not exists eventos_status_idx   on public.eventos(status);
create index if not exists eventos_operador_idx on public.eventos(operador_id);
create index if not exists eventos_secao_idx    on public.eventos(secao_id);
create index if not exists eventos_tipo_idx     on public.eventos(tipo_codigo);

-- ---------- Fotos ----------
create table if not exists public.fotos (
  id           bigserial primary key,
  evento_id    bigint not null references public.eventos(id) on delete cascade,
  tipo         text not null check (tipo in ('referencia','execucao')),
  etapa        text check (etapa in ('antes','depois')),
  path         text not null unique,
  bytes        integer,
  lat          double precision,
  lon          double precision,
  precisao     real,
  tirada_em    timestamptz,
  enviado_por  uuid references public.perfis(id) default auth.uid(),
  criado_em    timestamptz not null default now(),
  arquivada_em timestamptz
);
create index if not exists fotos_evento_idx on public.fotos(evento_id);

-- ---------- Histórico ----------
create table if not exists public.historico (
  id          bigserial primary key,
  evento_id   bigint not null references public.eventos(id) on delete cascade,
  acao        text not null,
  status_de   text,
  status_para text,
  usuario_id  uuid references public.perfis(id) default auth.uid(),
  comentario  text,
  em          timestamptz not null default now()
);
create index if not exists historico_evento_idx on public.historico(evento_id);

-- =====================================================================
-- Funções de apoio
-- =====================================================================
create or replace function public.meu_perfil() returns text
language sql stable security definer set search_path = public as $$
  select perfil from public.perfis where id = auth.uid() and ativo
$$;

create or replace function public.minha_equipe() returns text
language sql stable security definer set search_path = public as $$
  select equipe from public.perfis where id = auth.uid() and ativo
$$;

-- Novo usuário: cria o perfil. O PRIMEIRO usuário do sistema vira
-- administrador ativo; os demais nascem inativos até o admin liberar.
create or replace function public.novo_usuario() returns trigger
language plpgsql security definer set search_path = public as $$
declare primeiro boolean;
begin
  select not exists (select 1 from public.perfis) into primeiro;
  insert into public.perfis (id, nome, usuario, perfil, ativo)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'nome', split_part(new.email,'@',1)),
    split_part(new.email,'@',1),
    case when primeiro then 'admin' else 'operador' end,
    primeiro
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists ao_criar_usuario on auth.users;
create trigger ao_criar_usuario after insert on auth.users
  for each row execute function public.novo_usuario();

-- Histórico automático: criação e edição da programação
create or replace function public.log_evento() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.historico (evento_id, acao, status_para, usuario_id)
    values (new.id, 'Programação criada', new.status, auth.uid());
  elsif new.status = old.status and (
        new.rodovia, new.km_ini, new.km_fim, new.lado, new.servico_id, new.servico, new.quantidade, new.unidade,
        new.criticidade, new.prazo, new.descricao, new.operador_id, new.equipe)
        is distinct from (
        old.rodovia, old.km_ini, old.km_fim, old.lado, old.servico_id, old.servico, old.quantidade, old.unidade,
        old.criticidade, old.prazo, old.descricao, old.operador_id, old.equipe) then
    insert into public.historico (evento_id, acao, usuario_id)
    values (new.id, 'Programação editada', auth.uid());
  end if;
  return new;
end $$;

create or replace function public.toca_atualizado() returns trigger
language plpgsql as $$
begin
  if new.status is distinct from old.status
     and coalesce(current_setting('sigec.rpc', true), '') <> '1' then
    raise exception 'O status só muda pelo fluxo do sistema';
  end if;
  new.atualizado_em := now();
  return new;
end $$;

drop trigger if exists eventos_log on public.eventos;
create trigger eventos_log after insert or update on public.eventos
  for each row execute function public.log_evento();
drop trigger if exists eventos_toca on public.eventos;
create trigger eventos_toca before update on public.eventos
  for each row execute function public.toca_atualizado();

-- =====================================================================
-- Mudanças de status (só por estas funções)
-- =====================================================================
create or replace function public.ev_pode_operar(p_id bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.eventos e
    where e.id = p_id
      and public.meu_perfil() = 'operador'
      and (e.operador_id = auth.uid()
           or (e.operador_id is null and e.equipe is not null and e.equipe = public.minha_equipe()))
  )
$$;

create or replace function public.ev_receber(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.ev_pode_operar(p_id) then raise exception 'Evento não pertence a este operador'; end if;
  perform set_config('sigec.rpc', '1', true);
  update public.eventos
     set status = 'recebido', recebido_em = now(),
         operador_id = coalesce(operador_id, auth.uid())
   where id = p_id and status = 'programado';
  if found then
    insert into public.historico (evento_id, acao, status_de, status_para)
    values (p_id, 'Recebido em campo', 'programado', 'recebido');
  end if;
end $$;

drop function if exists public.ev_concluir(bigint, text, double precision, double precision);
create or replace function public.ev_concluir(p_id bigint, p_obs text, p_lat double precision, p_lon double precision, p_qtd numeric default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_status text;
begin
  if not public.ev_pode_operar(p_id) then raise exception 'Evento não pertence a este operador'; end if;
  select status into v_status from public.eventos where id = p_id;
  if v_status = 'executado' then return; end if;   -- reenvio da fila: ignora
  if v_status not in ('programado','recebido','devolvido') then
    raise exception 'Evento não pode ser concluído no status %', v_status;
  end if;
  if not exists (select 1 from public.fotos where evento_id = p_id and tipo = 'execucao') then
    raise exception 'Envie pelo menos uma foto da execução';
  end if;
  perform set_config('sigec.rpc', '1', true);
  update public.eventos
     set status = 'executado', executado_em = now(), executado_por = auth.uid(),
         operador_id = coalesce(operador_id, auth.uid()),
         obs_execucao = p_obs, exec_lat = p_lat, exec_lon = p_lon,
         qtd_executada = coalesce(p_qtd, qtd_executada)
   where id = p_id;
  insert into public.historico (evento_id, acao, status_de, status_para, comentario)
  values (p_id, 'Executado em campo', v_status, 'executado', nullif(p_obs,''));
end $$;

create or replace function public.ev_validar(p_id bigint, p_comentario text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.meu_perfil() not in ('tecnico','admin') then raise exception 'Somente a sala técnica valida'; end if;
  perform set_config('sigec.rpc', '1', true);
  update public.eventos set status = 'concluido', validado_em = now(), validado_por = auth.uid()
   where id = p_id and status = 'executado';
  if not found then raise exception 'Evento não está aguardando validação'; end if;
  insert into public.historico (evento_id, acao, status_de, status_para, comentario)
  values (p_id, 'Validado e concluído', 'executado', 'concluido', nullif(p_comentario,''));
end $$;

create or replace function public.ev_devolver(p_id bigint, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.meu_perfil() not in ('tecnico','admin') then raise exception 'Somente a sala técnica devolve'; end if;
  if coalesce(trim(p_motivo),'') = '' then raise exception 'Informe o motivo da devolução'; end if;
  perform set_config('sigec.rpc', '1', true);
  update public.eventos set status = 'devolvido', devolvido_em = now(), motivo_devolucao = p_motivo
   where id = p_id and status = 'executado';
  if not found then raise exception 'Evento não está aguardando validação'; end if;
  insert into public.historico (evento_id, acao, status_de, status_para, comentario)
  values (p_id, 'Devolvido ao campo', 'executado', 'devolvido', p_motivo);
end $$;

create or replace function public.ev_cancelar(p_id bigint, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare v_status text;
begin
  if public.meu_perfil() not in ('escritorio','admin') then raise exception 'Somente o escritório cancela'; end if;
  select status into v_status from public.eventos where id = p_id;
  if v_status in ('concluido','cancelado') then raise exception 'Evento já encerrado'; end if;
  perform set_config('sigec.rpc', '1', true);
  update public.eventos set status = 'cancelado', cancelado_em = now(), motivo_cancelamento = p_motivo
   where id = p_id;
  insert into public.historico (evento_id, acao, status_de, status_para, comentario)
  values (p_id, 'Cancelado', v_status, 'cancelado', nullif(p_motivo,''));
end $$;

-- =====================================================================
-- Segurança (RLS): cada perfil só vê e faz o que deve
-- =====================================================================
alter table public.perfis    enable row level security;
alter table public.eventos   enable row level security;
alter table public.fotos     enable row level security;
alter table public.historico enable row level security;
alter table public.tipos_servico     enable row level security;
alter table public.rodovias          enable row level security;
alter table public.secoes            enable row level security;
alter table public.subsecoes         enable row level security;
alter table public.subsecao_servicos enable row level security;

do $$ declare t text; begin
  foreach t in array array['tipos_servico','rodovias','secoes','subsecoes','subsecao_servicos'] loop
    execute format('drop policy if exists %1$s_ler on public.%1$s', t);
    execute format('create policy %1$s_ler on public.%1$s for select to authenticated using (public.meu_perfil() is not null)', t);
    execute format('drop policy if exists %1$s_admin on public.%1$s', t);
    execute format('create policy %1$s_admin on public.%1$s for all to authenticated using (public.meu_perfil() = ''admin'') with check (public.meu_perfil() = ''admin'')', t);
  end loop;
end $$;

drop policy if exists perfis_ler on public.perfis;
create policy perfis_ler on public.perfis for select to authenticated
  using (id = auth.uid() or public.meu_perfil() is not null);
drop policy if exists perfis_admin on public.perfis;
create policy perfis_admin on public.perfis for update to authenticated
  using (public.meu_perfil() = 'admin') with check (public.meu_perfil() = 'admin');

drop policy if exists eventos_ler on public.eventos;
create policy eventos_ler on public.eventos for select to authenticated using (
  public.meu_perfil() in ('admin','escritorio','tecnico')
  or (public.meu_perfil() = 'operador' and (
        operador_id = auth.uid()
        or (operador_id is null and equipe is not null and equipe = public.minha_equipe())))
);
drop policy if exists eventos_criar on public.eventos;
create policy eventos_criar on public.eventos for insert to authenticated
  with check (public.meu_perfil() in ('admin','escritorio') and status = 'programado');
drop policy if exists eventos_editar on public.eventos;
create policy eventos_editar on public.eventos for update to authenticated
  using (public.meu_perfil() in ('admin','escritorio'))
  with check (public.meu_perfil() in ('admin','escritorio'));
drop policy if exists eventos_excluir on public.eventos;
create policy eventos_excluir on public.eventos for delete to authenticated
  using (public.meu_perfil() in ('admin','escritorio') and status = 'programado');

drop policy if exists fotos_ler on public.fotos;
create policy fotos_ler on public.fotos for select to authenticated
  using (exists (select 1 from public.eventos e where e.id = evento_id));
drop policy if exists fotos_criar on public.fotos;
create policy fotos_criar on public.fotos for insert to authenticated with check (
  (tipo = 'referencia' and public.meu_perfil() in ('admin','escritorio'))
  or (tipo = 'execucao' and public.ev_pode_operar(evento_id))
);
drop policy if exists fotos_arquivar on public.fotos;
create policy fotos_arquivar on public.fotos for update to authenticated
  using (public.meu_perfil() in ('admin','tecnico'));
drop policy if exists fotos_excluir on public.fotos;
create policy fotos_excluir on public.fotos for delete to authenticated
  using (public.meu_perfil() in ('admin','escritorio'));

drop policy if exists historico_ler on public.historico;
create policy historico_ler on public.historico for select to authenticated
  using (exists (select 1 from public.eventos e where e.id = evento_id));

-- =====================================================================
-- Armazenamento das fotos (bucket privado)
-- =====================================================================
insert into storage.buckets (id, name, public)
values ('fotos', 'fotos', false)
on conflict (id) do nothing;

drop policy if exists sigec_fotos_ler on storage.objects;
create policy sigec_fotos_ler on storage.objects for select to authenticated
  using (bucket_id = 'fotos' and public.meu_perfil() is not null);
drop policy if exists sigec_fotos_enviar on storage.objects;
create policy sigec_fotos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and public.meu_perfil() is not null);
drop policy if exists sigec_fotos_atualizar on storage.objects;
create policy sigec_fotos_atualizar on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and public.meu_perfil() is not null);
drop policy if exists sigec_fotos_apagar on storage.objects;
create policy sigec_fotos_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and public.meu_perfil() in ('admin','tecnico','escritorio'));

-- =====================================================================
-- Atualização ao vivo (a sala técnica vê na hora o que chega do campo)
-- =====================================================================
do $$ begin
  alter publication supabase_realtime add table public.eventos;
exception when duplicate_object then null; when undefined_object then null;
end $$;

-- ===== Catálogo padrão (gerado) =====

insert into public.tipos_servico (codigo, nome) values
  (1, 'Inspeção'),
  (2, 'Limpeza'),
  (3, 'Desobstrução'),
  (4, 'Roçada'),
  (5, 'Poda'),
  (6, 'Corte'),
  (7, 'Recolhimento'),
  (8, 'Transporte'),
  (9, 'Reparo'),
  (10, 'Recuperação'),
  (11, 'Recomposição'),
  (12, 'Reconstrução'),
  (13, 'Substituição'),
  (14, 'Implantação'),
  (15, 'Revitalização'),
  (16, 'Pintura'),
  (17, 'Regularização'),
  (18, 'Nivelamento'),
  (19, 'Escavação'),
  (20, 'Compactação'),
  (21, 'Desassoreamento'),
  (22, 'Estabilização'),
  (23, 'Selagem'),
  (24, 'Impermeabilização'),
  (25, 'Tratamento'),
  (26, 'Remoção'),
  (27, 'Destinação de resíduos'),
  (28, 'Monitoramento'),
  (29, 'Sinalização'),
  (30, 'Conservação preventiva')
on conflict (codigo) do nothing;

insert into public.rodovias (nome, ordem) values
  ('BR-153/MG', 1),
  ('BR-153/GO', 2),
  ('BR-262/MG', 3),
  ('BR-060/GO', 4)
on conflict (nome) do nothing;

insert into public.secoes (codigo, nome, descricao, ordem) values
  (1, 'Drenagem', null, 1),
  (2, 'Poda e Manejo da Vegetação', null, 2),
  (3, 'Faixa de Domínio', null, 3),
  (4, 'OAE – Obras de Arte Especiais', 'Pontes, viadutos, passarelas e estruturas especiais.', 4),
  (5, 'Pavimento Flexível', null, 5),
  (6, 'Pavimento Rígido', null, 6),
  (7, 'Sinalização Horizontal', null, 7),
  (8, 'Sinalização Vertical', null, 8),
  (9, 'Segurança Viária – Dispositivos de Proteção', null, 9),
  (10, 'Taludes e Terraplenagem', null, 10),
  (11, 'Acostamentos e Acessos', null, 11),
  (12, 'Limpeza e Conservação da Plataforma', null, 12),
  (13, 'OAC – Obras de Arte Correntes', 'Estruturas de drenagem e travessia de cursos d''água.', 13),
  (14, 'Edificações e Instalações Operacionais', null, 14),
  (15, 'Iluminação Pública e Sistemas Elétricos', null, 15),
  (16, 'Dispositivos de Segurança e Emergência', null, 16)
on conflict (codigo) do nothing;

insert into public.subsecoes (secao_id, nome, unidade, ordem)
select sc.id, v.nome, v.unidade, v.ordem from (values
  (1, 'Sarjeta', 'm', 1),
  (1, 'Canaleta', 'm', 2),
  (1, 'Meio-fio', 'm', 3),
  (1, 'Valeta de proteção', 'm', 4),
  (1, 'Bueiro tubular', 'un', 5),
  (1, 'Bueiro celular', 'un', 6),
  (1, 'Caixa coletora', 'un', 7),
  (1, 'Caixa de passagem', 'un', 8),
  (1, 'Descidas d''água', 'm', 9),
  (1, 'Dissipador de energia', 'un', 10),
  (1, 'Saída d''água', 'un', 11),
  (1, 'Entrada d''água', 'un', 12),
  (1, 'Dreno profundo', 'm', 13),
  (1, 'Dreno superficial', 'm', 14),
  (1, 'Muro de ala', 'un', 15),
  (1, 'Escada hidráulica', 'm', 16),
  (1, 'Dreno de pavimento', 'm', 17),
  (2, 'Árvores', 'un', 1),
  (2, 'Galhos', 'un', 2),
  (2, 'Vegetação arbustiva', 'm²', 3),
  (2, 'Árvores com risco', 'un', 4),
  (2, 'Vegetação sobre a pista', 'm', 5),
  (2, 'Vegetação sobre sinalização', 'un', 6),
  (2, 'Vegetação próxima à rede elétrica', 'm', 7),
  (2, 'Tocões e raízes', 'un', 8),
  (2, 'Resíduos vegetais', 'm³', 9),
  (2, 'Árvores inclinadas', 'un', 10),
  (3, 'Roçada manual', 'm²', 1),
  (3, 'Roçada mecanizada', 'm²', 2),
  (3, 'Refilamento', 'm', 3),
  (3, 'Cerca de divisa', 'm', 4),
  (3, 'Cerca de proteção', 'm', 5),
  (3, 'Aceiro', 'm²', 6),
  (3, 'Vegetação invasora', 'm²', 7),
  (3, 'Faixa lateral', 'm²', 8),
  (3, 'Terreno marginal', 'm²', 9),
  (3, 'Acessos irregulares', 'un', 10),
  (3, 'Ocupações irregulares', 'un', 11),
  (3, 'Entulho e resíduos', 'm³', 12),
  (3, 'Taludes', 'm²', 13),
  (3, 'Marcos de divisa', 'un', 14),
  (4, 'Tabuleiro', 'm²', 1),
  (4, 'Lajes', 'm²', 2),
  (4, 'Guarda-corpo', 'm', 3),
  (4, 'Guarda-rodas', 'm', 4),
  (4, 'Juntas de dilatação', 'm', 5),
  (4, 'Aparelhos de apoio', 'un', 6),
  (4, 'Pilares', 'un', 7),
  (4, 'Vigas', 'un', 8),
  (4, 'Encontros', 'un', 9),
  (4, 'Cortinas', 'un', 10),
  (4, 'Cabeceiras', 'un', 11),
  (4, 'Drenagem da OAE', 'un', 12),
  (4, 'Passeio de pedestres', 'm²', 13),
  (4, 'Elementos metálicos', 'm²', 14),
  (4, 'Estrutura de concreto', 'm²', 15),
  (4, 'Fundação', 'un', 16),
  (5, 'Revestimento asfáltico', 'm²', 1),
  (5, 'Panelas', 'm²', 2),
  (5, 'Trincas', 'm', 3),
  (5, 'Fissuras', 'm', 4),
  (5, 'Afundamentos', 'm²', 5),
  (5, 'Ondulações', 'm²', 6),
  (5, 'Desgaste superficial', 'm²', 7),
  (5, 'Desagregação', 'm²', 8),
  (5, 'Bordos do pavimento', 'm', 9),
  (5, 'Acostamento', 'm²', 10),
  (5, 'Remendos', 'm²', 11),
  (5, 'Deflexões', 'km', 12),
  (6, 'Placas de concreto', 'm²', 1),
  (6, 'Juntas longitudinais', 'm', 2),
  (6, 'Juntas transversais', 'm', 3),
  (6, 'Fissuras', 'm', 4),
  (6, 'Quebras de placas', 'un', 5),
  (6, 'Barras de transferência', 'un', 6),
  (6, 'Acostamento de concreto', 'm²', 7),
  (6, 'Superfície de concreto', 'm²', 8),
  (7, 'Faixa de bordo', 'm²', 1),
  (7, 'Faixa central', 'm²', 2),
  (7, 'Faixa contínua', 'm²', 3),
  (7, 'Faixa seccionada', 'm²', 4),
  (7, 'Faixa de pedestres', 'm²', 5),
  (7, 'Setas direcionais', 'un', 6),
  (7, 'Símbolos e legendas', 'un', 7),
  (7, 'Marcas de canalização', 'm²', 8),
  (7, 'Tachões', 'un', 9),
  (7, 'Tachas refletivas', 'un', 10),
  (7, 'Pintura de zebrado', 'm²', 11),
  (8, 'Placas regulamentares', 'un', 1),
  (8, 'Placas de advertência', 'un', 2),
  (8, 'Placas indicativas', 'un', 3),
  (8, 'Placas educativas', 'un', 4),
  (8, 'Placas de orientação', 'un', 5),
  (8, 'Suportes metálicos', 'un', 6),
  (8, 'Estruturas de sustentação', 'un', 7),
  (8, 'Películas refletivas', 'un', 8),
  (8, 'Placas danificadas', 'un', 9),
  (8, 'Placas encobertas', 'un', 10),
  (9, 'Defensa metálica', 'm', 1),
  (9, 'Terminal de defensa', 'un', 2),
  (9, 'Atenuador de impacto', 'un', 3),
  (9, 'Barreira de concreto', 'm', 4),
  (9, 'Guarda-corpo rodoviário', 'm', 5),
  (9, 'Delineadores', 'un', 6),
  (9, 'Balizadores', 'un', 7),
  (9, 'Marcadores de alinhamento', 'un', 8),
  (9, 'Dispositivos antiofuscantes', 'm', 9),
  (9, 'Dispositivos de proteção de pilares', 'un', 10),
  (9, 'Cercas de proteção', 'm', 11),
  (10, 'Talude de corte', 'm²', 1),
  (10, 'Talude de aterro', 'm²', 2),
  (10, 'Erosões', 'm³', 3),
  (10, 'Ravinas', 'm³', 4),
  (10, 'Voçorocas', 'm³', 5),
  (10, 'Escorregamentos', 'm³', 6),
  (10, 'Solo exposto', 'm²', 7),
  (10, 'Bermas', 'm²', 8),
  (10, 'Aterros', 'm³', 9),
  (10, 'Cortes', 'm²', 10),
  (10, 'Contenções', 'm²', 11),
  (10, 'Proteção vegetal', 'm²', 12),
  (11, 'Acostamento pavimentado', 'm²', 1),
  (11, 'Acostamento não pavimentado', 'm²', 2),
  (11, 'Acessos particulares', 'un', 3),
  (11, 'Acessos comerciais', 'un', 4),
  (11, 'Acessos rurais', 'un', 5),
  (11, 'Entroncamentos', 'un', 6),
  (11, 'Retornos', 'un', 7),
  (11, 'Áreas de escape', 'm²', 8),
  (11, 'Baías de ônibus', 'un', 9),
  (11, 'Áreas de estacionamento', 'm²', 10),
  (12, 'Pista de rolamento', 'km', 1),
  (12, 'Acostamento', 'km', 2),
  (12, 'Canteiro central', 'm²', 3),
  (12, 'Faixa de domínio', 'km', 4),
  (12, 'Ilhas e refúgios', 'un', 5),
  (12, 'Meio-fio', 'm', 6),
  (12, 'Resíduos sólidos', 'm³', 7),
  (12, 'Animais mortos', 'un', 8),
  (12, 'Derramamento de cargas', 'un', 9),
  (12, 'Areia e terra na pista', 'm³', 10),
  (12, 'Materiais diversos', 'm³', 11),
  (13, 'Bueiro tubular', 'un', 1),
  (13, 'Bueiro celular', 'un', 2),
  (13, 'Bueiro metálico', 'un', 3),
  (13, 'Galeria', 'm', 4),
  (13, 'Boca de bueiro', 'un', 5),
  (13, 'Ala de bueiro', 'un', 6),
  (13, 'Berço de assentamento', 'un', 7),
  (13, 'Enrocamento', 'm³', 8),
  (13, 'Travessias hidráulicas', 'un', 9),
  (14, 'Bases operacionais', 'un', 1),
  (14, 'Prédios administrativos', 'un', 2),
  (14, 'Banheiros', 'un', 3),
  (14, 'Coberturas', 'm²', 4),
  (14, 'Calhas', 'm', 5),
  (14, 'Instalações elétricas', 'un', 6),
  (14, 'Instalações hidráulicas', 'un', 7),
  (14, 'Cercamento', 'm', 8),
  (14, 'Pavimentação interna', 'm²', 9),
  (14, 'Iluminação', 'un', 10),
  (15, 'Postes', 'un', 1),
  (15, 'Luminárias', 'un', 2),
  (15, 'Lâmpadas', 'un', 3),
  (15, 'Braços de iluminação', 'un', 4),
  (15, 'Cabeamento', 'm', 5),
  (15, 'Quadros elétricos', 'un', 6),
  (15, 'Aterramento', 'un', 7),
  (15, 'Iluminação de OAE', 'un', 8),
  (15, 'Iluminação de acessos', 'un', 9),
  (16, 'Telefones de emergência', 'un', 1),
  (16, 'Painéis de mensagem variável', 'un', 2),
  (16, 'Câmeras de monitoramento', 'un', 3),
  (16, 'Sensores e equipamentos', 'un', 4),
  (16, 'Sistemas de detecção', 'un', 5),
  (16, 'Sistemas de comunicação', 'un', 6)
) as v(secao_codigo, nome, unidade, ordem)
join public.secoes sc on sc.codigo = v.secao_codigo
on conflict (secao_id, nome) do nothing;

insert into public.subsecao_servicos (subsecao_id, nome, tipo_codigo, ordem)
select ss.id, v.nome, v.tipo, v.ordem from (values
  (1, 'Sarjeta', 'Limpeza', 2, 1),
  (1, 'Sarjeta', 'Desobstrução', 3, 2),
  (1, 'Sarjeta', 'Reparo', 9, 3),
  (1, 'Sarjeta', 'Reconstrução', 12, 4),
  (1, 'Sarjeta', 'Recomposição', 11, 5),
  (1, 'Canaleta', 'Limpeza', 2, 1),
  (1, 'Canaleta', 'Desobstrução', 3, 2),
  (1, 'Canaleta', 'Reparo', 9, 3),
  (1, 'Canaleta', 'Reconstrução', 12, 4),
  (1, 'Meio-fio', 'Limpeza', 2, 1),
  (1, 'Meio-fio', 'Reparo', 9, 2),
  (1, 'Meio-fio', 'Recomposição', 11, 3),
  (1, 'Meio-fio', 'Implantação', 14, 4),
  (1, 'Valeta de proteção', 'Limpeza', 2, 1),
  (1, 'Valeta de proteção', 'Desobstrução', 3, 2),
  (1, 'Valeta de proteção', 'Escavação', 19, 3),
  (1, 'Valeta de proteção', 'Conformação', 17, 4),
  (1, 'Bueiro tubular', 'Limpeza', 2, 1),
  (1, 'Bueiro tubular', 'Desobstrução', 3, 2),
  (1, 'Bueiro tubular', 'Desassoreamento', 21, 3),
  (1, 'Bueiro tubular', 'Reparo', 9, 4),
  (1, 'Bueiro tubular', 'Substituição', 13, 5),
  (1, 'Bueiro celular', 'Limpeza', 2, 1),
  (1, 'Bueiro celular', 'Desobstrução', 3, 2),
  (1, 'Bueiro celular', 'Reparo estrutural', 9, 3),
  (1, 'Bueiro celular', 'Recuperação', 10, 4),
  (1, 'Caixa coletora', 'Limpeza', 2, 1),
  (1, 'Caixa coletora', 'Desobstrução', 3, 2),
  (1, 'Caixa coletora', 'Reparo', 9, 3),
  (1, 'Caixa coletora', 'Reconstrução', 12, 4),
  (1, 'Caixa de passagem', 'Limpeza', 2, 1),
  (1, 'Caixa de passagem', 'Desobstrução', 3, 2),
  (1, 'Caixa de passagem', 'Reparo', 9, 3),
  (1, 'Descidas d''água', 'Limpeza', 2, 1),
  (1, 'Descidas d''água', 'Desobstrução', 3, 2),
  (1, 'Descidas d''água', 'Reparo', 9, 3),
  (1, 'Descidas d''água', 'Reconstrução', 12, 4),
  (1, 'Dissipador de energia', 'Limpeza', 2, 1),
  (1, 'Dissipador de energia', 'Reparo', 9, 2),
  (1, 'Dissipador de energia', 'Reconstrução', 12, 3),
  (1, 'Saída d''água', 'Limpeza', 2, 1),
  (1, 'Saída d''água', 'Desobstrução', 3, 2),
  (1, 'Saída d''água', 'Recomposição', 11, 3),
  (1, 'Entrada d''água', 'Limpeza', 2, 1),
  (1, 'Entrada d''água', 'Desobstrução', 3, 2),
  (1, 'Entrada d''água', 'Reparo', 9, 3),
  (1, 'Dreno profundo', 'Limpeza', 2, 1),
  (1, 'Dreno profundo', 'Desobstrução', 3, 2),
  (1, 'Dreno profundo', 'Recuperação', 10, 3),
  (1, 'Dreno superficial', 'Limpeza', 2, 1),
  (1, 'Dreno superficial', 'Desobstrução', 3, 2),
  (1, 'Dreno superficial', 'Recomposição', 11, 3),
  (1, 'Muro de ala', 'Reparo', 9, 1),
  (1, 'Muro de ala', 'Recuperação', 10, 2),
  (1, 'Muro de ala', 'Reconstrução', 12, 3),
  (1, 'Escada hidráulica', 'Limpeza', 2, 1),
  (1, 'Escada hidráulica', 'Desobstrução', 3, 2),
  (1, 'Escada hidráulica', 'Reparo', 9, 3),
  (1, 'Dreno de pavimento', 'Limpeza', 2, 1),
  (1, 'Dreno de pavimento', 'Desobstrução', 3, 2),
  (1, 'Dreno de pavimento', 'Recuperação', 10, 3),
  (2, 'Árvores', 'Poda', 5, 1),
  (2, 'Árvores', 'Poda de levantamento', 5, 2),
  (2, 'Árvores', 'Poda de segurança', 5, 3),
  (2, 'Galhos', 'Supressão', 6, 1),
  (2, 'Galhos', 'Remoção', 26, 2),
  (2, 'Galhos', 'Desgalhamento', 5, 3),
  (2, 'Vegetação arbustiva', 'Poda', 5, 1),
  (2, 'Vegetação arbustiva', 'Corte', 6, 2),
  (2, 'Vegetação arbustiva', 'Remoção', 26, 3),
  (2, 'Árvores com risco', 'Supressão autorizada', 6, 1),
  (2, 'Árvores com risco', 'Remoção', 26, 2),
  (2, 'Vegetação sobre a pista', 'Corte', 6, 1),
  (2, 'Vegetação sobre a pista', 'Remoção', 26, 2),
  (2, 'Vegetação sobre a pista', 'Limpeza', 2, 3),
  (2, 'Vegetação sobre sinalização', 'Poda', 5, 1),
  (2, 'Vegetação sobre sinalização', 'Desobstrução visual', 3, 2),
  (2, 'Vegetação próxima à rede elétrica', 'Poda especializada', 5, 1),
  (2, 'Vegetação próxima à rede elétrica', 'Remoção autorizada', 26, 2),
  (2, 'Tocões e raízes', 'Remoção', 26, 1),
  (2, 'Tocões e raízes', 'Destocamento', 26, 2),
  (2, 'Resíduos vegetais', 'Recolhimento', 7, 1),
  (2, 'Resíduos vegetais', 'Transporte', 8, 2),
  (2, 'Resíduos vegetais', 'Destinação', 27, 3),
  (2, 'Árvores inclinadas', 'Avaliação', 1, 1),
  (2, 'Árvores inclinadas', 'Poda', 5, 2),
  (2, 'Árvores inclinadas', 'Supressão autorizada', 6, 3),
  (3, 'Roçada manual', 'Corte', 4, 1),
  (3, 'Roçada manual', 'Acabamento', 4, 2),
  (3, 'Roçada manual', 'Limpeza', 2, 3),
  (3, 'Roçada mecanizada', 'Corte', 4, 1),
  (3, 'Roçada mecanizada', 'Acabamento', 4, 2),
  (3, 'Roçada mecanizada', 'Limpeza', 2, 3),
  (3, 'Refilamento', 'Corte lateral', 6, 1),
  (3, 'Refilamento', 'Regularização', 17, 2),
  (3, 'Cerca de divisa', 'Reparo', 9, 1),
  (3, 'Cerca de divisa', 'Substituição', 13, 2),
  (3, 'Cerca de divisa', 'Implantação', 14, 3),
  (3, 'Cerca de proteção', 'Reparo', 9, 1),
  (3, 'Cerca de proteção', 'Recomposição', 11, 2),
  (3, 'Cerca de proteção', 'Implantação', 14, 3),
  (3, 'Aceiro', 'Implantação', 14, 1),
  (3, 'Aceiro', 'Manutenção', 30, 2),
  (3, 'Aceiro', 'Limpeza', 2, 3),
  (3, 'Vegetação invasora', 'Controle', 26, 1),
  (3, 'Vegetação invasora', 'Remoção', 26, 2),
  (3, 'Faixa lateral', 'Limpeza', 2, 1),
  (3, 'Faixa lateral', 'Conservação', 30, 2),
  (3, 'Faixa lateral', 'Regularização', 17, 3),
  (3, 'Terreno marginal', 'Limpeza', 2, 1),
  (3, 'Terreno marginal', 'Nivelamento', 18, 2),
  (3, 'Terreno marginal', 'Remoção de resíduos', 7, 3),
  (3, 'Acessos irregulares', 'Identificação', 1, 1),
  (3, 'Acessos irregulares', 'Bloqueio', 14, 2),
  (3, 'Acessos irregulares', 'Regularização', 17, 3),
  (3, 'Ocupações irregulares', 'Identificação', 1, 1),
  (3, 'Ocupações irregulares', 'Comunicação', 28, 2),
  (3, 'Ocupações irregulares', 'Acompanhamento', 28, 3),
  (3, 'Entulho e resíduos', 'Recolhimento', 7, 1),
  (3, 'Entulho e resíduos', 'Transporte', 8, 2),
  (3, 'Entulho e resíduos', 'Destinação', 27, 3),
  (3, 'Taludes', 'Roçada', 4, 1),
  (3, 'Taludes', 'Limpeza', 2, 2),
  (3, 'Taludes', 'Controle de vegetação', 4, 3),
  (3, 'Marcos de divisa', 'Identificação', 1, 1),
  (3, 'Marcos de divisa', 'Recuperação', 10, 2),
  (3, 'Marcos de divisa', 'Substituição', 13, 3),
  (4, 'Tabuleiro', 'Limpeza', 2, 1),
  (4, 'Tabuleiro', 'Reparo', 9, 2),
  (4, 'Tabuleiro', 'Recuperação', 10, 3),
  (4, 'Lajes', 'Inspeção', 1, 1),
  (4, 'Lajes', 'Reparo', 9, 2),
  (4, 'Lajes', 'Recuperação estrutural', 10, 3),
  (4, 'Guarda-corpo', 'Reparo', 9, 1),
  (4, 'Guarda-corpo', 'Substituição', 13, 2),
  (4, 'Guarda-corpo', 'Pintura', 16, 3),
  (4, 'Guarda-rodas', 'Reparo', 9, 1),
  (4, 'Guarda-rodas', 'Recomposição', 11, 2),
  (4, 'Juntas de dilatação', 'Limpeza', 2, 1),
  (4, 'Juntas de dilatação', 'Reparo', 9, 2),
  (4, 'Juntas de dilatação', 'Substituição', 13, 3),
  (4, 'Aparelhos de apoio', 'Inspeção', 1, 1),
  (4, 'Aparelhos de apoio', 'Recuperação', 10, 2),
  (4, 'Aparelhos de apoio', 'Substituição', 13, 3),
  (4, 'Pilares', 'Inspeção', 1, 1),
  (4, 'Pilares', 'Reparo', 9, 2),
  (4, 'Pilares', 'Recuperação', 10, 3),
  (4, 'Vigas', 'Inspeção', 1, 1),
  (4, 'Vigas', 'Reparo estrutural', 9, 2),
  (4, 'Encontros', 'Limpeza', 2, 1),
  (4, 'Encontros', 'Reparo', 9, 2),
  (4, 'Encontros', 'Recuperação', 10, 3),
  (4, 'Cortinas', 'Reparo', 9, 1),
  (4, 'Cortinas', 'Recuperação', 10, 2),
  (4, 'Cabeceiras', 'Reparo', 9, 1),
  (4, 'Cabeceiras', 'Recomposição', 11, 2),
  (4, 'Drenagem da OAE', 'Limpeza', 2, 1),
  (4, 'Drenagem da OAE', 'Desobstrução', 3, 2),
  (4, 'Drenagem da OAE', 'Reparo', 9, 3),
  (4, 'Passeio de pedestres', 'Limpeza', 2, 1),
  (4, 'Passeio de pedestres', 'Reparo', 9, 2),
  (4, 'Passeio de pedestres', 'Recomposição', 11, 3),
  (4, 'Elementos metálicos', 'Tratamento anticorrosivo', 25, 1),
  (4, 'Elementos metálicos', 'Pintura', 16, 2),
  (4, 'Elementos metálicos', 'Recuperação', 10, 3),
  (4, 'Estrutura de concreto', 'Tratamento de fissuras', 25, 1),
  (4, 'Estrutura de concreto', 'Recuperação', 10, 2),
  (4, 'Estrutura de concreto', 'Recomposição', 11, 3),
  (4, 'Fundação', 'Inspeção', 1, 1),
  (4, 'Fundação', 'Avaliação de erosão e solapamento', 1, 2),
  (5, 'Revestimento asfáltico', 'Reparo', 9, 1),
  (5, 'Revestimento asfáltico', 'Recuperação', 10, 2),
  (5, 'Revestimento asfáltico', 'Recomposição', 11, 3),
  (5, 'Panelas', 'Tapa-buraco', 9, 1),
  (5, 'Panelas', 'Remendo profundo', 9, 2),
  (5, 'Trincas', 'Selagem', 23, 1),
  (5, 'Trincas', 'Tratamento', 25, 2),
  (5, 'Fissuras', 'Tratamento', 25, 1),
  (5, 'Fissuras', 'Selagem', 23, 2),
  (5, 'Afundamentos', 'Correção', 11, 1),
  (5, 'Afundamentos', 'Recomposição', 11, 2),
  (5, 'Ondulações', 'Regularização', 17, 1),
  (5, 'Ondulações', 'Fresagem e recomposição', 11, 2),
  (5, 'Desgaste superficial', 'Tratamento superficial', 25, 1),
  (5, 'Desgaste superficial', 'Recuperação', 10, 2),
  (5, 'Desagregação', 'Recomposição', 11, 1),
  (5, 'Desagregação', 'Recuperação', 10, 2),
  (5, 'Bordos do pavimento', 'Reparo', 9, 1),
  (5, 'Bordos do pavimento', 'Recomposição', 11, 2),
  (5, 'Acostamento', 'Recuperação', 10, 1),
  (5, 'Acostamento', 'Recomposição', 11, 2),
  (5, 'Acostamento', 'Regularização', 17, 3),
  (5, 'Remendos', 'Reparo', 9, 1),
  (5, 'Remendos', 'Recomposição', 11, 2),
  (5, 'Deflexões', 'Avaliação', 1, 1),
  (5, 'Deflexões', 'Tratamento corretivo', 25, 2),
  (6, 'Placas de concreto', 'Reparo', 9, 1),
  (6, 'Placas de concreto', 'Substituição', 13, 2),
  (6, 'Placas de concreto', 'Recuperação', 10, 3),
  (6, 'Juntas longitudinais', 'Limpeza', 2, 1),
  (6, 'Juntas longitudinais', 'Selagem', 23, 2),
  (6, 'Juntas longitudinais', 'Reparo', 9, 3),
  (6, 'Juntas transversais', 'Limpeza', 2, 1),
  (6, 'Juntas transversais', 'Selagem', 23, 2),
  (6, 'Juntas transversais', 'Reparo', 9, 3),
  (6, 'Fissuras', 'Tratamento', 25, 1),
  (6, 'Fissuras', 'Selagem', 23, 2),
  (6, 'Quebras de placas', 'Recomposição', 11, 1),
  (6, 'Quebras de placas', 'Substituição', 13, 2),
  (6, 'Barras de transferência', 'Recuperação', 10, 1),
  (6, 'Barras de transferência', 'Substituição', 13, 2),
  (6, 'Acostamento de concreto', 'Reparo', 9, 1),
  (6, 'Acostamento de concreto', 'Recomposição', 11, 2),
  (6, 'Superfície de concreto', 'Recuperação', 10, 1),
  (6, 'Superfície de concreto', 'Tratamento', 25, 2),
  (7, 'Faixa de bordo', 'Pintura', 16, 1),
  (7, 'Faixa de bordo', 'Repintura', 16, 2),
  (7, 'Faixa de bordo', 'Recuperação', 10, 3),
  (7, 'Faixa central', 'Pintura', 16, 1),
  (7, 'Faixa central', 'Repintura', 16, 2),
  (7, 'Faixa central', 'Recuperação', 10, 3),
  (7, 'Faixa contínua', 'Implantação', 14, 1),
  (7, 'Faixa contínua', 'Revitalização', 15, 2),
  (7, 'Faixa seccionada', 'Implantação', 14, 1),
  (7, 'Faixa seccionada', 'Revitalização', 15, 2),
  (7, 'Faixa de pedestres', 'Implantação', 14, 1),
  (7, 'Faixa de pedestres', 'Repintura', 16, 2),
  (7, 'Setas direcionais', 'Implantação', 14, 1),
  (7, 'Setas direcionais', 'Repintura', 16, 2),
  (7, 'Símbolos e legendas', 'Implantação', 14, 1),
  (7, 'Símbolos e legendas', 'Revitalização', 15, 2),
  (7, 'Marcas de canalização', 'Implantação', 14, 1),
  (7, 'Marcas de canalização', 'Recuperação', 10, 2),
  (7, 'Tachões', 'Implantação', 14, 1),
  (7, 'Tachões', 'Substituição', 13, 2),
  (7, 'Tachas refletivas', 'Implantação', 14, 1),
  (7, 'Tachas refletivas', 'Substituição', 13, 2),
  (7, 'Pintura de zebrado', 'Implantação', 14, 1),
  (7, 'Pintura de zebrado', 'Revitalização', 15, 2),
  (8, 'Placas regulamentares', 'Implantação', 14, 1),
  (8, 'Placas regulamentares', 'Substituição', 13, 2),
  (8, 'Placas regulamentares', 'Limpeza', 2, 3),
  (8, 'Placas de advertência', 'Implantação', 14, 1),
  (8, 'Placas de advertência', 'Substituição', 13, 2),
  (8, 'Placas de advertência', 'Limpeza', 2, 3),
  (8, 'Placas indicativas', 'Implantação', 14, 1),
  (8, 'Placas indicativas', 'Substituição', 13, 2),
  (8, 'Placas indicativas', 'Limpeza', 2, 3),
  (8, 'Placas educativas', 'Implantação', 14, 1),
  (8, 'Placas educativas', 'Substituição', 13, 2),
  (8, 'Placas de orientação', 'Implantação', 14, 1),
  (8, 'Placas de orientação', 'Substituição', 13, 2),
  (8, 'Suportes metálicos', 'Reparo', 9, 1),
  (8, 'Suportes metálicos', 'Substituição', 13, 2),
  (8, 'Suportes metálicos', 'Pintura', 16, 3),
  (8, 'Estruturas de sustentação', 'Recuperação', 10, 1),
  (8, 'Estruturas de sustentação', 'Substituição', 13, 2),
  (8, 'Películas refletivas', 'Substituição', 13, 1),
  (8, 'Películas refletivas', 'Recuperação', 10, 2),
  (8, 'Placas danificadas', 'Reparo', 9, 1),
  (8, 'Placas danificadas', 'Substituição', 13, 2),
  (8, 'Placas encobertas', 'Desobstrução', 3, 1),
  (8, 'Placas encobertas', 'Poda', 5, 2),
  (9, 'Defensa metálica', 'Reparo', 9, 1),
  (9, 'Defensa metálica', 'Substituição', 13, 2),
  (9, 'Defensa metálica', 'Implantação', 14, 3),
  (9, 'Terminal de defensa', 'Reparo', 9, 1),
  (9, 'Terminal de defensa', 'Substituição', 13, 2),
  (9, 'Terminal de defensa', 'Implantação', 14, 3),
  (9, 'Atenuador de impacto', 'Inspeção', 1, 1),
  (9, 'Atenuador de impacto', 'Reparo', 9, 2),
  (9, 'Atenuador de impacto', 'Substituição', 13, 3),
  (9, 'Barreira de concreto', 'Reparo', 9, 1),
  (9, 'Barreira de concreto', 'Recomposição', 11, 2),
  (9, 'Guarda-corpo rodoviário', 'Reparo', 9, 1),
  (9, 'Guarda-corpo rodoviário', 'Substituição', 13, 2),
  (9, 'Delineadores', 'Implantação', 14, 1),
  (9, 'Delineadores', 'Substituição', 13, 2),
  (9, 'Balizadores', 'Implantação', 14, 1),
  (9, 'Balizadores', 'Substituição', 13, 2),
  (9, 'Marcadores de alinhamento', 'Implantação', 14, 1),
  (9, 'Marcadores de alinhamento', 'Substituição', 13, 2),
  (9, 'Dispositivos antiofuscantes', 'Reparo', 9, 1),
  (9, 'Dispositivos antiofuscantes', 'Substituição', 13, 2),
  (9, 'Dispositivos de proteção de pilares', 'Implantação', 14, 1),
  (9, 'Dispositivos de proteção de pilares', 'Recuperação', 10, 2),
  (9, 'Cercas de proteção', 'Reparo', 9, 1),
  (9, 'Cercas de proteção', 'Substituição', 13, 2),
  (10, 'Talude de corte', 'Limpeza', 2, 1),
  (10, 'Talude de corte', 'Regularização', 17, 2),
  (10, 'Talude de corte', 'Estabilização', 22, 3),
  (10, 'Talude de aterro', 'Regularização', 17, 1),
  (10, 'Talude de aterro', 'Recuperação', 10, 2),
  (10, 'Talude de aterro', 'Estabilização', 22, 3),
  (10, 'Erosões', 'Tratamento', 25, 1),
  (10, 'Erosões', 'Recomposição', 11, 2),
  (10, 'Ravinas', 'Preenchimento', 11, 1),
  (10, 'Ravinas', 'Recomposição', 11, 2),
  (10, 'Voçorocas', 'Recuperação', 10, 1),
  (10, 'Voçorocas', 'Contenção', 22, 2),
  (10, 'Escorregamentos', 'Remoção', 26, 1),
  (10, 'Escorregamentos', 'Estabilização', 22, 2),
  (10, 'Escorregamentos', 'Recomposição', 11, 3),
  (10, 'Solo exposto', 'Proteção', 22, 1),
  (10, 'Solo exposto', 'Revegetação', 14, 2),
  (10, 'Bermas', 'Limpeza', 2, 1),
  (10, 'Bermas', 'Regularização', 17, 2),
  (10, 'Aterros', 'Recomposição', 11, 1),
  (10, 'Aterros', 'Compactação', 20, 2),
  (10, 'Cortes', 'Regularização', 17, 1),
  (10, 'Cortes', 'Limpeza', 2, 2),
  (10, 'Contenções', 'Reparo', 9, 1),
  (10, 'Contenções', 'Recuperação', 10, 2),
  (10, 'Contenções', 'Estabilização', 22, 3),
  (10, 'Proteção vegetal', 'Plantio', 14, 1),
  (10, 'Proteção vegetal', 'Hidrossemeadura', 14, 2),
  (10, 'Proteção vegetal', 'Manutenção', 30, 3),
  (11, 'Acostamento pavimentado', 'Reparo', 9, 1),
  (11, 'Acostamento pavimentado', 'Recuperação', 10, 2),
  (11, 'Acostamento pavimentado', 'Limpeza', 2, 3),
  (11, 'Acostamento não pavimentado', 'Regularização', 17, 1),
  (11, 'Acostamento não pavimentado', 'Patrolamento', 17, 2),
  (11, 'Acostamento não pavimentado', 'Compactação', 20, 3),
  (11, 'Acessos particulares', 'Regularização', 17, 1),
  (11, 'Acessos particulares', 'Manutenção', 30, 2),
  (11, 'Acessos comerciais', 'Recuperação', 10, 1),
  (11, 'Acessos comerciais', 'Limpeza', 2, 2),
  (11, 'Acessos rurais', 'Regularização', 17, 1),
  (11, 'Acessos rurais', 'Manutenção', 30, 2),
  (11, 'Entroncamentos', 'Limpeza', 2, 1),
  (11, 'Entroncamentos', 'Recuperação', 10, 2),
  (11, 'Entroncamentos', 'Sinalização', 29, 3),
  (11, 'Retornos', 'Limpeza', 2, 1),
  (11, 'Retornos', 'Manutenção', 30, 2),
  (11, 'Retornos', 'Recuperação', 10, 3),
  (11, 'Áreas de escape', 'Limpeza', 2, 1),
  (11, 'Áreas de escape', 'Conservação', 30, 2),
  (11, 'Áreas de escape', 'Recuperação', 10, 3),
  (11, 'Baías de ônibus', 'Limpeza', 2, 1),
  (11, 'Baías de ônibus', 'Reparo', 9, 2),
  (11, 'Baías de ônibus', 'Sinalização', 29, 3),
  (11, 'Áreas de estacionamento', 'Limpeza', 2, 1),
  (11, 'Áreas de estacionamento', 'Conservação', 30, 2),
  (11, 'Áreas de estacionamento', 'Recuperação', 10, 3),
  (12, 'Pista de rolamento', 'Varrição', 2, 1),
  (12, 'Pista de rolamento', 'Limpeza', 2, 2),
  (12, 'Pista de rolamento', 'Remoção de resíduos', 7, 3),
  (12, 'Acostamento', 'Varrição', 2, 1),
  (12, 'Acostamento', 'Limpeza', 2, 2),
  (12, 'Acostamento', 'Remoção de resíduos', 7, 3),
  (12, 'Canteiro central', 'Limpeza', 2, 1),
  (12, 'Canteiro central', 'Roçada', 4, 2),
  (12, 'Canteiro central', 'Remoção de resíduos', 7, 3),
  (12, 'Faixa de domínio', 'Limpeza', 2, 1),
  (12, 'Faixa de domínio', 'Recolhimento de resíduos', 7, 2),
  (12, 'Ilhas e refúgios', 'Limpeza', 2, 1),
  (12, 'Ilhas e refúgios', 'Conservação', 30, 2),
  (12, 'Meio-fio', 'Limpeza', 2, 1),
  (12, 'Meio-fio', 'Desobstrução', 3, 2),
  (12, 'Resíduos sólidos', 'Recolhimento', 7, 1),
  (12, 'Resíduos sólidos', 'Transporte', 8, 2),
  (12, 'Resíduos sólidos', 'Destinação', 27, 3),
  (12, 'Animais mortos', 'Recolhimento', 7, 1),
  (12, 'Animais mortos', 'Destinação', 27, 2),
  (12, 'Derramamento de cargas', 'Limpeza', 2, 1),
  (12, 'Derramamento de cargas', 'Remoção', 26, 2),
  (12, 'Derramamento de cargas', 'Descontaminação', 2, 3),
  (12, 'Areia e terra na pista', 'Remoção', 26, 1),
  (12, 'Areia e terra na pista', 'Limpeza', 2, 2),
  (12, 'Materiais diversos', 'Recolhimento', 7, 1),
  (12, 'Materiais diversos', 'Transporte', 8, 2),
  (13, 'Bueiro tubular', 'Limpeza', 2, 1),
  (13, 'Bueiro tubular', 'Desobstrução', 3, 2),
  (13, 'Bueiro tubular', 'Reparo', 9, 3),
  (13, 'Bueiro celular', 'Limpeza', 2, 1),
  (13, 'Bueiro celular', 'Desobstrução', 3, 2),
  (13, 'Bueiro celular', 'Recuperação', 10, 3),
  (13, 'Bueiro metálico', 'Limpeza', 2, 1),
  (13, 'Bueiro metálico', 'Recuperação', 10, 2),
  (13, 'Bueiro metálico', 'Substituição', 13, 3),
  (13, 'Galeria', 'Limpeza', 2, 1),
  (13, 'Galeria', 'Desobstrução', 3, 2),
  (13, 'Galeria', 'Reparo', 9, 3),
  (13, 'Boca de bueiro', 'Limpeza', 2, 1),
  (13, 'Boca de bueiro', 'Recomposição', 11, 2),
  (13, 'Ala de bueiro', 'Reparo', 9, 1),
  (13, 'Ala de bueiro', 'Reconstrução', 12, 2),
  (13, 'Berço de assentamento', 'Recuperação', 10, 1),
  (13, 'Berço de assentamento', 'Recomposição', 11, 2),
  (13, 'Enrocamento', 'Recomposição', 11, 1),
  (13, 'Enrocamento', 'Proteção', 22, 2),
  (13, 'Travessias hidráulicas', 'Limpeza', 2, 1),
  (13, 'Travessias hidráulicas', 'Desobstrução', 3, 2),
  (13, 'Travessias hidráulicas', 'Recuperação', 10, 3),
  (14, 'Bases operacionais', 'Limpeza', 2, 1),
  (14, 'Bases operacionais', 'Conservação', 30, 2),
  (14, 'Bases operacionais', 'Reparo', 9, 3),
  (14, 'Prédios administrativos', 'Manutenção civil', 9, 1),
  (14, 'Prédios administrativos', 'Pintura', 16, 2),
  (14, 'Banheiros', 'Limpeza', 2, 1),
  (14, 'Banheiros', 'Reparo hidráulico', 9, 2),
  (14, 'Coberturas', 'Reparo', 9, 1),
  (14, 'Coberturas', 'Impermeabilização', 24, 2),
  (14, 'Calhas', 'Limpeza', 2, 1),
  (14, 'Calhas', 'Desobstrução', 3, 2),
  (14, 'Calhas', 'Reparo', 9, 3),
  (14, 'Instalações elétricas', 'Inspeção', 1, 1),
  (14, 'Instalações elétricas', 'Reparo', 9, 2),
  (14, 'Instalações elétricas', 'Substituição', 13, 3),
  (14, 'Instalações hidráulicas', 'Inspeção', 1, 1),
  (14, 'Instalações hidráulicas', 'Reparo', 9, 2),
  (14, 'Instalações hidráulicas', 'Substituição', 13, 3),
  (14, 'Cercamento', 'Reparo', 9, 1),
  (14, 'Cercamento', 'Substituição', 13, 2),
  (14, 'Pavimentação interna', 'Reparo', 9, 1),
  (14, 'Pavimentação interna', 'Recuperação', 10, 2),
  (14, 'Iluminação', 'Manutenção', 30, 1),
  (14, 'Iluminação', 'Substituição', 13, 2),
  (15, 'Postes', 'Implantação', 14, 1),
  (15, 'Postes', 'Reparo', 9, 2),
  (15, 'Postes', 'Substituição', 13, 3),
  (15, 'Luminárias', 'Limpeza', 2, 1),
  (15, 'Luminárias', 'Reparo', 9, 2),
  (15, 'Luminárias', 'Substituição', 13, 3),
  (15, 'Lâmpadas', 'Substituição', 13, 1),
  (15, 'Braços de iluminação', 'Reparo', 9, 1),
  (15, 'Braços de iluminação', 'Substituição', 13, 2),
  (15, 'Cabeamento', 'Inspeção', 1, 1),
  (15, 'Cabeamento', 'Reparo', 9, 2),
  (15, 'Cabeamento', 'Substituição', 13, 3),
  (15, 'Quadros elétricos', 'Inspeção', 1, 1),
  (15, 'Quadros elétricos', 'Manutenção', 30, 2),
  (15, 'Aterramento', 'Inspeção', 1, 1),
  (15, 'Aterramento', 'Recuperação', 10, 2),
  (15, 'Iluminação de OAE', 'Manutenção', 30, 1),
  (15, 'Iluminação de OAE', 'Substituição', 13, 2),
  (15, 'Iluminação de acessos', 'Manutenção', 30, 1),
  (15, 'Iluminação de acessos', 'Substituição', 13, 2),
  (16, 'Telefones de emergência', 'Inspeção', 1, 1),
  (16, 'Telefones de emergência', 'Reparo', 9, 2),
  (16, 'Painéis de mensagem variável', 'Inspeção', 1, 1),
  (16, 'Painéis de mensagem variável', 'Manutenção', 30, 2),
  (16, 'Câmeras de monitoramento', 'Inspeção', 1, 1),
  (16, 'Câmeras de monitoramento', 'Manutenção', 30, 2),
  (16, 'Sensores e equipamentos', 'Inspeção', 1, 1),
  (16, 'Sensores e equipamentos', 'Substituição', 13, 2),
  (16, 'Sistemas de detecção', 'Manutenção', 30, 1),
  (16, 'Sistemas de detecção', 'Calibração', 30, 2),
  (16, 'Sistemas de comunicação', 'Inspeção', 1, 1),
  (16, 'Sistemas de comunicação', 'Reparo', 9, 2)
) as v(secao_codigo, subsecao, nome, tipo, ordem)
join public.secoes sc on sc.codigo = v.secao_codigo
join public.subsecoes ss on ss.secao_id = sc.id and ss.nome = v.subsecao
on conflict (subsecao_id, nome) do nothing;

-- Pronto. Volte ao app e crie o primeiro usuário (ele vira administrador).
