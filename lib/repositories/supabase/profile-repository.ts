import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database, Tables } from "@/lib/db/database.types";
import type { Profile } from "@/lib/domain/types";
import { fromPostgresError } from "@/lib/repositories/errors";
import type { ProfileRepository, ProfileUpdate } from "@/lib/repositories/types";

type ProfileRow = Tables<"profiles">;

const COLUMNS = "id, full_name, currency, created_at" as const;

function toDomain(row: Pick<ProfileRow, "id" | "full_name" | "currency" | "created_at">): Profile {
  return {
    id: row.id,
    fullName: row.full_name,
    currency: row.currency,
    createdAt: row.created_at,
  };
}

export class SupabaseProfileRepository implements ProfileRepository {
  constructor(
    private readonly db: SupabaseClient<Database>,
    private readonly userId: string,
  ) {}

  async getCurrent(): Promise<Profile | null> {
    const { data, error } = await this.db
      .from("profiles")
      .select(COLUMNS)
      .eq("id", this.userId)
      .maybeSingle();
    if (error) throw fromPostgresError(error);
    return data ? toDomain(data) : null;
  }

  async update(input: ProfileUpdate): Promise<Profile> {
    const patch: { full_name?: string | null; currency?: string } = {};
    if (input.fullName !== undefined) patch.full_name = input.fullName;
    if (input.currency !== undefined) patch.currency = input.currency;

    const { data, error } = await this.db
      .from("profiles")
      .update(patch)
      .eq("id", this.userId)
      .select(COLUMNS)
      .single();
    if (error) throw fromPostgresError(error);
    return toDomain(data);
  }
}
