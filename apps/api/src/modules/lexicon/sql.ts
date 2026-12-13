import { sql } from 'drizzle-orm';

/** A Postgres array expression from JS values (drizzle would expand a plain array into a row list). */
export const pgArray = (values: (string | number | boolean | null)[], type: string) =>
  sql`array[${sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )}]::${sql.raw(type)}[]`;

/** Escapes LIKE wildcards (use with `escape '\'`). */
export const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');
