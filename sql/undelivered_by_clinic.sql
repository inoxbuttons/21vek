-- Зарегистрированные, но ещё не доставленные заявки по клиникам.
-- docker compose exec -T postgres psql -U postgres -d clinic < sql/undelivered_by_clinic.sql
SELECT c.name AS clinic,
       count(r.id) AS registered_not_delivered,
       count(r.id) FILTER (WHERE o.id IS NOT NULL) AS waiting_for_queue,
       count(r.id) FILTER (WHERE r.id IS NOT NULL AND o.id IS NULL) AS waiting_for_people_or_triage
FROM app.clinics c
LEFT JOIN app.requests r
  ON r.clinic_id = c.id
 AND NOT EXISTS (SELECT 1 FROM app.outbox d
                 WHERE d.request_id = r.id AND d.kind = 'deliver' AND d.status = 'done')
LEFT JOIN app.outbox o ON o.request_id = r.id AND o.kind = 'deliver'
GROUP BY c.id, c.name
ORDER BY c.name;
