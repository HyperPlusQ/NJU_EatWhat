-- NJU EatWhat 云同步建表 + RLS（Supabase SQL Editor 里完整执行一次即可）
-- 策略：匿名可读未隐藏行、可新增；不开放改删（举报走 reports 表，站长后台处理）

create table if not exists places (
  id text primary key,
  name text not null check (char_length(name) between 1 and 40),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  hours text check (char_length(hours) <= 20),
  phone text check (char_length(phone) <= 20),
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists foods (
  id text primary key,
  place_id text not null references places(id),
  name text not null check (char_length(name) between 1 and 40),
  price numeric check (price >= 0),
  tags text[] not null default '{}',
  description text check (char_length(description) <= 200),
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists foods_place_id_idx on foods(place_id);

create table if not exists reviews (
  id text primary key,
  food_id text not null references foods(id),
  nickname text check (char_length(nickname) <= 20),
  taste smallint check (taste between 1 and 5),
  portion smallint check (portion between 1 and 5),
  value smallint check (value between 1 and 5),
  queue smallint check (queue between 1 and 5),
  body text check (char_length(body) <= 500),
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists reviews_food_id_idx on reviews(food_id);

create table if not exists reports (
  id bigint generated always as identity primary key,
  target_kind text not null check (target_kind in ('place', 'food', 'review')),
  target_id text not null,
  reason text check (char_length(reason) <= 200),
  created_at timestamptz not null default now()
);

alter table places enable row level security;
alter table foods enable row level security;
alter table reviews enable row level security;
alter table reports enable row level security;

drop policy if exists "public read" on places;
create policy "public read" on places for select using (hidden = false);
drop policy if exists "public read" on foods;
create policy "public read" on foods for select using (hidden = false);
drop policy if exists "public read" on reviews;
create policy "public read" on reviews for select using (hidden = false);

drop policy if exists "public insert" on places;
create policy "public insert" on places for insert with check (
  char_length(name) between 1 and 40 and lat between -90 and 90 and lng between -180 and 180
);
drop policy if exists "public insert" on foods;
create policy "public insert" on foods for insert with check (
  char_length(name) between 1 and 40 and (price is null or price >= 0)
);
drop policy if exists "public insert" on reviews;
create policy "public insert" on reviews for insert with check (
  taste between 1 and 5 and portion between 1 and 5 and value between 1 and 5 and queue between 1 and 5
);
drop policy if exists "public insert" on reports;
create policy "public insert" on reports for insert with check (true);

-- 实时订阅：别人提交后你的页面自动出现
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'places') then
    alter publication supabase_realtime add table places;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'foods') then
    alter publication supabase_realtime add table foods;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'reviews') then
    alter publication supabase_realtime add table reviews;
  end if;
end $$;
