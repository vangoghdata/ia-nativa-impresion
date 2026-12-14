// Datos PUBLICOS de Supabase. La publishable key es segura de incluir en la app
// (respeta RLS, igual que la anon vieja). NO pongas aqui la secret key.
module.exports = {
  SUPABASE_URL: 'https://supabase.ianativa.co',
  SUPABASE_PUBLISHABLE_KEY: 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJzdXBhYmFzZSIsImlhdCI6MTc4NjU4NzcyMCwiZXhwIjo0OTQyMjYxMzIwLCJyb2xlIjoiYW5vbiJ9.yCrDQqRm-XzJfIGavV9PtSVG6mhRB0eMF8825Kv8glI',
  // El panel: de aqui baja la copia para sin internet y a aqui envia los pedidos al volver la conexion.
  PANEL_URL: 'https://ianativa.co',
  // Puerto local donde la app escucha el regreso del login de Google.
  // Debe estar permitido en Supabase -> Authentication -> URL Configuration.
  REDIRECT_PORT: 9788,
};
