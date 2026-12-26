import { Prisma } from "@prisma/client";
import { HOLIDAY_WORDS, holidayHidden } from "./genres";

/**
 * "AND this is not a holiday song", for a query on "Track", or nothing while
 * holiday music is in season. The same test as isHolidaySong in ./genres.
 */
export function inSeason(alias: string, now: Date = new Date()): Prisma.Sql {
  if (!holidayHidden(now)) return Prisma.empty;
  const t = Prisma.raw(alias);
  const words = `\\m(${HOLIDAY_WORDS})\\M`;
  return Prisma.sql`
      AND ${t}."genre" IS DISTINCT FROM 'Holiday'
      AND ${t}."title" !~* ${words}
      AND COALESCE(${t}."albumName", '') !~* ${words}`;
}
