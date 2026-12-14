export default async function ResultadoConexion({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <div className="tarjeta">
      {error ? (
        <>
          <h1>No se pudo conectar</h1>
          <p className="aviso error">{error}</p>
        </>
      ) : (
        <>
          <h1>Mercado Pago conectado</h1>
          <p>Listo. Ya podés cerrar esta página.</p>
        </>
      )}
    </div>
  );
}
