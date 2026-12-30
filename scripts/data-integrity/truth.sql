-- Independent synthetic fixture truth. Use the app separately for authorised HTTP checks.
select jsonb_build_object('label',s.label,
 'participants',coalesce((select jsonb_agg(jsonb_build_array(p.id,p.employee_no,p.status) order by p.sequence_no,p.id) from public.participants p where p.session_id=md5('fixture session '||s.label)::uuid),'[]'),
 'examinations',coalesce((select jsonb_agg(jsonb_build_array(e.id,e.participant_id,e.round_no,e.item_count) order by e.round_no,e.id) from public.examinations e join public.participants p on p.id=e.participant_id where p.session_id=md5('fixture session '||s.label)::uuid),'[]'),
 'queue',case when s.waiting then (select coalesce(jsonb_agg(jsonb_build_array(q.participant_id,q.queue_position) order by q.queue_position),'[]') from public.build_standard_waiting_queue(md5('fixture session '||s.label)::uuid) q) end)
from (values ('p0',false),('p1',false),('p200',false),('p249',false),('p250',false),('p251',false),
 ('p400',false),('p499',false),('p500',false),('p600',false),('p400x3',false),('p999',false),('p1000',false),
 ('p1001',false),('p1500',false),('p2000',false),('p2001',false),('p3000',false),('q0',true),('q200',true),
 ('q249',true),('q250',true),('q251',true),('q400',true),('q999',true),('q1000',true),('q1001',true),('q1500',true),('q2001',true)) s(label,waiting);
select jsonb_build_object('label','sessions','sessions',coalesce(jsonb_agg(id order by session_date desc,created_at desc,id),'[]'))
from public.health_sessions where status<>'closed' and company_name like '合成%';
