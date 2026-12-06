// Configuração pública do GF. A chave abaixo é a chave PUBLICÁVEL do Supabase
// (feita para ficar no navegador); o acesso real é controlado pelas regras do
// banco (RLS e funções). Nunca coloque aqui chave service_role ou segredos.
window.GF_CONFIG = {
  supabaseUrl: 'https://rubzloqnfcuumaejfuuz.supabase.co',
  supabaseKey: 'sb_publishable_r2uRooh-WYlD-D7Ids9_FA_Ca1GpjUh',
  whatsappSuporte: '5555997118847',
  // Pagamento Pix/cartão pelo app (Asaas). Ligar (true) só depois de cadastrar ASAAS_API_KEY
  // nos segredos do Supabase e publicar a função gf-pagamento.
  pagamentoApp: false,
  // Chave do Google Maps (Maps Embed API), restrita ao domínio appdoguincheiro.com no Google Cloud.
  // Vazia: o app usa o mapa aberto (OpenStreetMap) e o botão "Ver rota no Google Maps".
  googleMapsKey: ''
};
