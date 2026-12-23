import { RerError } from '@runeditrun/rer/errors';
import { PortabilityError } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';
import { tombstone } from '@runeditrun/rer/modules/portability/journal';

// An archive opens with its manifest. The restore itself checks both files whole and names what is wrong with one.
async function manifest(path) {
 try { for await (const record of fileRecords(path)) return record; }
 catch (error) { if (!(error instanceof PortabilityError) && error.message !== 'archive_json') throw error; }
}

/**
 * Trowel erases and expires a contact in its row, takes a choice back and replaces a question or a number there too, and
 * records a stop in a row of its own. The journal says that this happened after the older backup, not to whom, so an
 * older backup would bring the person, the choice or the words back and lose the stop.
 */
export async function refuseOlderThanErasure({ path, journal }) {
 if (!journal) return;
 const [older, newer] = await Promise.all([manifest(path), manifest(journal)]);
 if (!older || !newer || older.sourceIdentity !== newer.sourceIdentity || older.epoch >= newer.epoch) return;
 if (!newer.journal.includes(await tombstone(newer.sourceIdentity, 'rer_portability_state', { id: 1 }))) return;
 throw new RerError('restore_refused', 'Restore refused (erasure_epoch): since the --input backup somebody was erased, expired, asked for no more replies, took a choice back or changed their request. Nothing was changed. Restore the backup given with --journal instead: rer import --input FILE.', 4);
}

export const guarded = portability => ({ ...portability, async import(context) {
 await refuseOlderThanErasure(context);
 return portability.import(context);
} });
