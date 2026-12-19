-- Teste (roda e desfaz): link de acompanhamento, código de chegada e chat.
do $$
declare a uuid; c uuid; pid uuid; s record; j jsonb; n int;
begin
  select id into a from public.gf_perfis where tipo = 'guincheiro' and aprovacao = 'aprovado' limit 1;
  select id into c from public.gf_perfis where id <> a limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role','authenticated')::text, true);
  insert into public.gf_pedidos(autor_id, tipo, origem, destino, veiculo, veiculo_tipo, condicao, data_servico)
  values (c, 'cliente', 'Santa Maria', 'Porto Alegre', 'Gol 2015', 'carro', 'anda', current_date) returning id into pid;
  update public.gf_pedidos set status='aceito', prestador_id=a, valor_combinado=500, aceito_em=now() where id=pid;
  select * into s from public.gf_pedido_segredos where pedido_id=pid;
  if s.codigo is null then raise exception 'sem codigo'; end if;
  j := public.gf_acompanhar(s.token);
  if j->>'origem' <> 'Santa Maria' then raise exception 'acompanhar falhou %', j; end if;
  if public.gf_acompanhar(gen_random_uuid()) is not null then raise exception 'token falso'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role','authenticated')::text, true);
  j := public.gf_meu_acompanhamento(pid);
  if j->>'codigo' is not null then raise exception 'prestador viu o codigo'; end if;
  -- codigo errado nao lanca excecao: devolve ok:false e a tentativa PRECISA ficar gravada
  if (public.gf_confirmar_chegada(pid, '0000x') ->> 'ok') <> 'false' then raise exception 'aceitou errado'; end if;
  select tentativas into n from public.gf_pedido_segredos where pedido_id=pid;
  if n <> 1 then raise exception 'tentativa nao contada (%)', n; end if;
  -- esgota o limite (2a a 5a)
  for k in 2..5 loop perform public.gf_confirmar_chegada(pid, '0000x'); end loop;
  select tentativas into n from public.gf_pedido_segredos where pedido_id=pid;
  if n <> 5 then raise exception 'contador parou em %', n; end if;
  -- bloqueado: nem o codigo certo passa
  if (public.gf_confirmar_chegada(pid, s.codigo) ->> 'bloqueado') <> 'true' then raise exception 'sem bloqueio apos 5 erros'; end if;
  if (select chegada_confirmada_em from public.gf_pedidos where id=pid) is not null then raise exception 'confirmou mesmo bloqueado'; end if;
  -- libera e confirma de verdade
  update public.gf_pedido_segredos set tentativas = 0 where pedido_id = pid;
  if (public.gf_confirmar_chegada(pid, s.codigo) ->> 'ok') <> 'true' then raise exception 'recusou codigo certo'; end if;
  if (select status from public.gf_pedidos where id=pid) <> 'no_local' then raise exception 'status'; end if;
  perform public.gf_enviar_mensagem(pid, 'Chego em 5 min');
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role','authenticated')::text, true);
  if public.gf_meu_acompanhamento(pid)->>'codigo' <> s.codigo then raise exception 'cliente sem codigo'; end if;
  raise exception 'TESTES_OK';
end $$;
