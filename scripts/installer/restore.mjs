import { RerError } from '@runeditrun/rer/errors';
import { PortabilityError } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';
import { tombstone } from '@runeditrun/rer/modules/portability/journal';

// The time in a row of each table that holds stops. A stop said again later has a newer one.
const times = { lead_reply_suppressions: 'recorded_at', lead_stops: 'stopped_at' };

// Read part by part, keeping only the stops. The restore itself names what is wrong with a file that cannot be read whole.
async function archive(path) {
 let manifest;
 const stops = new Map();
 try {
  for await (const record of fileRecords(path)) {
   if (record.kind === 'manifest') manifest = record;
   if (record.kind === 'part') for (const { kind, table, row } of record.items) {
    if (kind === 'row' && Object.hasOwn(times, table)) stops.set(table + ' ' + row.digest, row[times[table]] ?? 0);
   }
  }
 } catch (error) {
  if (error instanceof PortabilityError || error.message === 'archive_json') return;
  throw error;
 }
 return { ...manifest, stops };
}

/** Whether `other` holds a stop that `one` lacks, or a later time for one. */
const lacksStop = (one, other) => [...other.stops].some(([stop, at]) => !(one.stops.get(stop) >= at));

/**
 * Trowel erases and expires a contact in its row, takes a choice back and replaces a question or a number there too, and
 * records a stop in a row of its own. The journal says that this happened after the older backup, not to whom, so an
 * older backup would bring the person, the choice or the words back and lose the stop. Two copies that ran on from
 * one backup can stand at the same point of the journal, so the stops themselves are compared as well.
 */
export async function refuseOlderThanErasure({ path, journal }) {
 if (!journal) return;
 const [older, newer] = await Promise.all([archive(path), archive(journal)]);
 if (!older || !newer || older.sourceIdentity !== newer.sourceIdentity) return;
 const erased = older.epoch < newer.epoch && newer.journal.includes(await tombstone(newer.sourceIdentity, 'rer_portability_state', { id: 1 }));
 if (!erased && !lacksStop(older, newer)) return;
 throw new RerError('restore_refused', 'Restore refused (erasure_epoch): since the --input backup somebody told this tool or another of the company’s tools to stop, was erased, expired, took a choice back or changed their request. Nothing was changed. Restore the backup given with --journal instead: rer import --input FILE.'
  + (lacksStop(newer, older) ? ' The --input backup also holds stops that the --journal one lacks. Restore it into another empty checkout and carry them over from there before any letter goes out: “Carry stops between tools” in src/trowel/agent/README.md.' : ''), 4);
}

export const guarded = portability => ({ ...portability, async import(context) {
 await refuseOlderThanErasure(context);
 return portability.import(context);
} });
