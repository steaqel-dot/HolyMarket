-- «Накрутка»: more platforms than Telegram/Instagram/TikTok/YouTube.
-- Widens the platform check and re-labels already synced services the same way
-- lib/smm.ts platformOf() does (category first); the next catalogue sync keeps it in step.

alter table public.smm_services drop constraint if exists smm_services_platform;
alter table public.smm_services add constraint smm_services_platform check (platform in (
  'telegram', 'instagram', 'tiktok', 'youtube', 'facebook', 'x', 'threads', 'vk', 'max', 'whatsapp', 'twitch', 'kick',
  'spotify', 'soundcloud', 'rutube', 'linkedin', 'reddit', 'pinterest', 'web', 'other'));

update public.smm_services s set platform = m.p
from (
  select service_id, case
    when c ~ 'telegram|телеграм' then 'telegram'
    when c ~ '\mthreads\M' then 'threads'
    when c ~ 'instagram|инстаграм' then 'instagram'
    when c ~ 'tik ?tok|тикток' then 'tiktok'
    when c ~ 'rutube|рутуб' then 'rutube'
    when c ~ 'youtube|ютуб' then 'youtube'
    when c ~ 'facebook|фейсбук' then 'facebook'
    when c ~ 'twitter|\(x\)' then 'x'
    when c ~ '\mvk\M|vk\.com|вконтакте' then 'vk'
    when c ~ 'max\.ru' then 'max'
    when c ~ 'whatsapp' then 'whatsapp'
    when c ~ 'twitch' then 'twitch'
    when c ~ '\mkick\M' then 'kick'
    when c ~ 'spotify' then 'spotify'
    when c ~ 'soundcloud' then 'soundcloud'
    when c ~ 'linkedin' then 'linkedin'
    when c ~ 'reddit' then 'reddit'
    when c ~ 'pinterest' then 'pinterest'
    when c ~ 'website traffic|ai traffic|linktree' then 'web'
  end p
  from (select service_id, lower(category) c from public.smm_services where platform = 'other') x
) m
where s.service_id = m.service_id and m.p is not null;
