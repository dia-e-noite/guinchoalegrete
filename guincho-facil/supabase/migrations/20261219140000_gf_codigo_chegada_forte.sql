-- GF · código de chegada sorteado com fonte forte.
--
-- random() é o gerador comum do PostgreSQL, semeado por sessão: quem observa alguns sorteios
-- da mesma sessão consegue prever os próximos. O código de chegada é a prova de que o
-- guincheiro chegou no cliente, então ele passa a sair de gen_random_uuid(), que é do núcleo
-- do PostgreSQL e usa pg_strong_random (a fonte do sistema operacional) — sem depender de
-- extensão nenhuma, ao contrário de pgcrypto, que em cada projeto mora num esquema diferente.
--
-- Só a geração daqui pra frente muda. Os códigos já entregues continuam valendo: trocá-los
-- agora mudaria o número no celular do cliente no meio de um atendimento em andamento.

create or replace function public.gf__codigo_chegada() returns text
language sql volatile set search_path = public as $$
  -- 7 dígitos hex (28 bits) do uuid, para caber em int sempre positivo
  select lpad((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 7))::bit(28)::int % 10000)::text, 4, '0')
$$;
revoke all on function public.gf__codigo_chegada() from public, anon, authenticated;

-- gera (ou renova) quando um guincheiro assume o atendimento
create or replace function public.gf__pedido_segredos() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.prestador_id is not null and new.prestador_id is distinct from old.prestador_id then
    insert into public.gf_pedido_segredos(pedido_id, token, codigo, tentativas)
    values (new.id, gen_random_uuid(), public.gf__codigo_chegada(), 0)
    on conflict (pedido_id) do update set token = excluded.token, codigo = excluded.codigo, tentativas = 0, criado_em = now();
    new.chegada_confirmada_em := null;
  end if;
  return new;
end $$;
