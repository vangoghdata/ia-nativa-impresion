// Datos PUBLICOS de Supabase. La publishable key es segura de incluir en la app
// (respeta RLS, igual que la anon vieja). NO pongas aqui la secret key.
module.exports = {
  SUPABASE_URL: 'https://kznipjdxkfaifydxajfu.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_E9ntLoWlGxI2bChvtWmMdw_cNHuQGz7',
  // Puerto local donde la app escucha el regreso del login de Google.
  // Debe estar permitido en Supabase -> Authentication -> URL Configuration.
  REDIRECT_PORT: 9788,
};
