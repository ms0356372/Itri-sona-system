insert into auth.users(id,email) values
('f1000000-0000-0000-0000-000000000001','all@example.test'),
('f1000000-0000-0000-0000-000000000002','reg@example.test'),
('f1000000-0000-0000-0000-000000000003','console@example.test'),
('f1000000-0000-0000-0000-000000000004','room@example.test'),
('f1000000-0000-0000-0000-000000000005','none@example.test');
update public.staff_permissions set can_registration=login_email in ('all@example.test','reg@example.test'),
 can_console=login_email in ('all@example.test','console@example.test'),
 can_room=login_email in ('all@example.test','room@example.test'),
 display_name='合成驗收帳號',is_active=true where login_email like '%@example.test';
create schema acceptance;
create table acceptance.scenarios(label text primary key, people int, rounds int, workflow text, waiting boolean);
insert into acceptance.scenarios values
 ('p0',0,0,'standard',false),('p1',1,12,'standard',false),('p200',200,200,'standard',false),
 ('p249',249,249,'standard',false),('p250',250,250,'standard',false),('p251',251,251,'standard',false),
 ('p400',400,400,'simple',false),('p499',499,1000,'standard',false),('p500',500,0,'standard',false),
 ('p600',600,1200,'standard',false),('p400x3',400,1200,'simple',false),('p999',999,999,'standard',false),
 ('p1000',1000,1000,'standard',false),('p1001',1001,1001,'standard',false),
 ('p1500',1500,0,'standard',false),('p2000',2000,2000,'standard',false),
 ('p2001',2001,2001,'standard',false),('p3000',3000,0,'standard',false),
 ('q0',0,0,'standard',true),('q200',200,0,'standard',true),('q249',249,0,'standard',true),
 ('q250',250,0,'standard',true),('q251',251,0,'standard',true),('q400',400,0,'standard',true),
 ('q999',999,0,'standard',true),('q1000',1000,0,'standard',true),('q1001',1001,0,'standard',true),
 ('q1500',1500,0,'standard',true),('q2001',2001,0,'standard',true);
insert into public.health_sessions(id,session_date,company_name,created_by,workflow_mode,room_count,created_at)
select md5('fixture session '||label)::uuid,date '2070-01-01','合成驗收 '||label,'f1000000-0000-0000-0000-000000000001',workflow,1,'2070-01-01T00:00:00Z'
from acceptance.scenarios;
insert into public.health_sessions(id,session_date,company_name,created_by,room_count,created_at,status)
select md5('spare session '||i)::uuid,date '2000-01-01','合成舊場次 '||i,'f1000000-0000-0000-0000-000000000001',1,'2000-01-01T00:00:00Z',
 case when i<=1972 then 'active'::public.session_status else 'closed'::public.session_status end
from generate_series(1,1980) i;
insert into public.participants(id,session_id,sequence_no,employee_no,full_name,gender,schedule_slot,group_code,planned_items,status,checkin_no,queue_number,checked_in_at)
select md5(c.label||' participant '||i)::uuid,s.id,case when c.workflow='simple' then i else ((i-1)/3)+1 end,
 case when i=c.people then 'ZZTAIL'||upper(c.label) when i=1 then '00125' when i=2 then '125' else 'SYN-'||i end,
 '合成測試員'||i,'',case when c.workflow='standard' then '07:30~08:00' end,case when c.workflow='standard' then 'A' end,array['腹部超音波'],st.status::public.work_status,
 case when c.workflow='simple' then i::text when st.status<>'未報到' then 'A'||i end,
 case when c.workflow='simple' then i end,
 case when st.status<>'未報到' then (s.session_date + time '07:30') at time zone 'Asia/Taipei' + i * interval '1 second' end
from acceptance.scenarios c join public.health_sessions s on s.company_name='合成驗收 '||c.label
cross join lateral generate_series(1,c.people) i
cross join lateral (select case when c.waiting then '等候中' when c.workflow='simple' then '等候中'
  else (array['未報到','等候中','已叫號','上廁所','心電圖','先做其他','檢查中','已完成'])[(i-1)%8+1] end status) st;
update public.participants p set status='已完成' from public.health_sessions s where s.id=p.session_id and s.workflow_mode='simple';
insert into public.examinations(id,participant_id,round_no,room_id,started_at,completed_at,duration_seconds,selected_items,actual_items,item_count,status)
select md5(c.label||' examination '||n)::uuid,md5(c.label||' participant '||(1+(n-1)%c.people))::uuid,
 1+(n-1)/c.people,'診間 1','2070-01-01T00:00:00Z','2070-01-01T00:01:00Z',60,array['腹部超音波'],array['腹部超音波'],1,'completed'
from acceptance.scenarios c cross join lateral generate_series(1,c.rounds) n;
insert into public.session_public_boards(session_id,public_board_token,public_board_enabled)
select md5('fixture session q1500')::uuid,repeat('f',64),true;
analyze;
