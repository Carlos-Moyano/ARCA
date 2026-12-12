-- Tareas programadas de la app, desde Supabase (gratis).
-- Correr una vez en Supabase → SQL Editor, reemplazando las dos marcas <...>.
-- Llama a la app cada 10 minutos: procesa la cola de facturas y, de paso, evita que Render la duerma.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'monotributo-cola',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := 'https://<DIRECCION-DE-LA-APP>.onrender.com/api/cron',
    headers := jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>'),
    timeout_milliseconds := 120000
  );
  $$
);

-- Para ver las últimas ejecuciones:
--   select * from cron.job_run_details order by start_time desc limit 10;
-- Para borrarla:
--   select cron.unschedule('monotributo-cola');
