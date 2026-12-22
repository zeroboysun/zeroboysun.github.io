-- 追剧日历 · 邮箱订阅共享表（在 Supabase SQL Editor 里整段执行一次）
-- 前端用 anon 公开 Key 只能 INSERT；Actions 用 service_role Key 读取，绕过 RLS。

create table if not exists public.email_subscribers (
  id          uuid primary key default gen_random_uuid(),
  email       text not null unique,
  enabled     boolean not null default true,
  source      text not null default 'website',
  created_at  timestamptz not null default now()
);

alter table public.email_subscribers enable row level security;

-- 访客端：仅允许提交订阅（insert），不能读取/修改/删除他人邮箱
drop policy if exists "anon insert" on public.email_subscribers;
create policy "anon insert" on public.email_subscribers
  for insert to anon
  with check (true);

-- 可选：允许已登录用户（本项目未用登录，保留备用）
drop policy if exists "auth insert" on public.email_subscribers;
create policy "auth insert" on public.email_subscribers
  for insert to authenticated
  with check (true);

-- 说明：service_role 角色默认绕过 RLS，供 GitHub Actions 读取全部订阅者。
-- 退订：可在 Supabase 表中把对应 email 的 enabled 置为 false，脚本会跳过。
