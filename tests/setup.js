import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdirSync, readFileSync } from "node:fs";

const SUPABASE = new URL("../supabase/", import.meta.url);

// These need Supabase services (Storage, Realtime, pg_cron, pg_net) that PGlite does not have.
const SKIPPED = /storage_realtime|email_dispatch_schedule/;

const SUPABASE_STANDIN = `
  create role authenticated; create role anon; create role service_role;
  create schema extensions; create extension pgcrypto with schema extensions;
  create schema auth;
  create table auth.users (
    instance_id uuid, id uuid primary key, aud text, role text, email text, encrypted_password text,
    email_confirmed_at timestamptz, raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}',
    created_at timestamptz default now(), updated_at timestamptz default now(), confirmation_token text,
    recovery_token text, email_change text, email_change_token_new text, email_change_token_current text,
    phone_change text, phone_change_token text, reauthentication_token text);
  create table auth.identities (
    id uuid default gen_random_uuid(), provider_id text, user_id uuid, identity_data jsonb, provider text,
    last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz);
  create table auth.mfa_factors (
    id uuid primary key default gen_random_uuid(), user_id uuid, status text, factor_type text default 'totp');
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
  create function public.rls_auto_enable() returns event_trigger language plpgsql as $$ begin end $$;
  grant usage on schema auth, extensions, public to authenticated, anon;
  grant select on auth.mfa_factors to authenticated;
`;

export const USERS = {
    admin: "a0000000-0000-4000-a000-000000000001",
    arif: "a0000000-0000-4000-a000-000000000011",
    shirin: "a0000000-0000-4000-a000-000000000012",
    fahim: "a0000000-0000-4000-a000-000000000101",
    nusrat: "a0000000-0000-4000-a000-000000000102",
    sadia: "a0000000-0000-4000-a000-000000000104"
};

export const COURSES = {
    web: "c0000000-0000-4000-a000-000000000001",
    dataStructures: "c0000000-0000-4000-a000-000000000004"
};

export async function createDatabase() {
    const db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(SUPABASE_STANDIN);
    const migrations = new URL("migrations/", SUPABASE);
    for (const file of readdirSync(migrations).filter(name => name.endsWith(".sql")).sort()) {
        if (!SKIPPED.test(file)) await db.exec(readFileSync(new URL(file, migrations), "utf8"));
    }
    await db.exec(readFileSync(new URL("seed.sql", SUPABASE), "utf8"));

    const query = async (sql, params) => (await db.query(sql, params)).rows;

    // Runs one statement as a signed-in user, with row level security applied.
    const as = (userId, sql, params) => db.transaction(async tx => {
        const claims = JSON.stringify({ sub: userId, role: "authenticated", aal: "aal1" });
        await tx.query("select set_config('request.jwt.claims', $1, true)", [claims]);
        await tx.exec("set local role authenticated");
        return (await tx.query(sql, params)).rows;
    });

    return { db, query, as };
}
