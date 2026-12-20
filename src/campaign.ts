import type { Config } from './config.js';
import { campaignPrefix, campaignRecord } from './growth-records.js';
import { RiscontroError } from './errors.js';
import { discussionConfig } from './mentions.js';
import { SqliteDriver } from './storage/sqlite.js';

export async function saveCampaign(
  path: string,
  project: string,
  input: unknown,
  forget: string | undefined,
  apply: boolean,
  expected?: Config,
) {
  const config = await discussionConfig(path, expected);
  if (!config.projects.some((p) => p.id === project))
    throw new RiscontroError('NOT_FOUND', 'Unknown campaign project.');
  const campaign = input !== undefined ? campaignRecord(input) : undefined;
  if (Boolean(campaign) === Boolean(forget) || (forget && !/^[a-z][a-z0-9_-]{0,63}$/.test(forget)))
    throw new RiscontroError('CONFIG', 'Supply a single campaign file or an ID to forget.');
  const prefix = campaignPrefix + project + ':';
  const key = prefix + (campaign?.id ?? forget);
  const driver = new SqliteDriver(path, { readOnly: !apply });
  const db = driver.database;
  try {
    db.exec(apply ? 'BEGIN IMMEDIATE' : 'BEGIN');
    const current = db.prepare("SELECT value FROM metadata WHERE key='config'").get()?.value;
    if (current !== JSON.stringify(config))
      throw new RiscontroError('CONFLICT', 'Project catalog changed. Review the campaign again.');
    const rows = db
      .prepare('SELECT key,value FROM metadata WHERE key>=? AND key<? LIMIT 25')
      .all(prefix, campaignPrefix + project + ';');
    const old = rows.find((r) => r.key === key);
    if (!campaign && !old) throw new RiscontroError('NOT_FOUND', 'Campaign not found.');
    if (campaign && old && old.value !== JSON.stringify(campaign))
      throw new RiscontroError(
        'CONFLICT',
        'This campaign ID is already in use. Choose another or explicitly forget it first.',
      );
    if (!old && rows.length >= 24)
      throw new RiscontroError('ROW_LIMIT', 'Keep at most 24 campaigns per project.');
    if (apply) {
      if (!campaign) db.prepare('DELETE FROM metadata WHERE key=?').run(key);
      else if (!old)
        db.prepare('INSERT INTO metadata(key,value) VALUES(?,?)').run(
          key,
          JSON.stringify(campaign),
        );
    }
    db.exec('COMMIT');
    return {
      project,
      mode: apply ? 'apply' : 'preview',
      action: !campaign ? 'remove' : old ? 'unchanged' : 'add',
      campaign: campaign ?? campaignRecord(JSON.parse(String(old!.value))),
    };
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
    driver.close();
  }
}
