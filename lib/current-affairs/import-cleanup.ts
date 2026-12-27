/**
 * CA-7.5a partial-insert fix (owner rule, 28 Dec 2026): when importDraft's write fails after the article row was
 * created, this removes THAT row and nothing else, and only while it is still untouched:
 *
 *   - the id is exactly the one returned by the insert of the same failed call (passed in; never looked up);
 *   - the article is DRAFT, has no publication pointer, no published_at, and the same author (or none) as the call;
 *   - it has at most one version, and that version is v1, DRAFT, never reviewed (reviewed_by NULL), never published;
 *   - no admin audit row exists for it (any studio action — save, submit, review — writes one);
 *   - the delete itself repeats the article conditions (id + DRAFT + no pointer + author), so a row that changed after
 *     the checks is not deleted.
 *
 * Any doubt (a check fails, a read fails, an unexpected row count) → nothing is deleted. The article's own children
 * (its version, sources, mappings) go with it through ON DELETE CASCADE: they were created by the same call.
 * No other table is written; no other row is addressed.
 */

export type ImportCleanupOutcome = 'REMOVED' | 'REFUSED' | 'FAILED';

/** The narrow part of a Supabase client this needs (a fake in tests). */
export interface CleanupClient {
  from(table: string): any;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function cleanupFailedImport(
  client: CleanupClient,
  created: { articleId: string; authorUserId: string | null },
): Promise<ImportCleanupOutcome> {
  const { articleId } = created;
  const author = created.authorUserId ?? null;
  if (typeof articleId !== 'string' || !UUID_RE.test(articleId)) return 'REFUSED';
  if (author !== null && (typeof author !== 'string' || !UUID_RE.test(author))) return 'REFUSED';

  try {
    // 1. the article row itself
    const art = await client
      .from('current_affairs_articles')
      .select('id, status, published_version_id, published_at, created_by')
      .eq('id', articleId);
    if (art.error) return 'FAILED';
    const rows = (art.data || []) as Array<Record<string, unknown>>;
    if (rows.length !== 1) return 'REFUSED';
    const a = rows[0];
    if (a.id !== articleId || a.status !== 'DRAFT' || a.published_version_id != null || a.published_at != null) return 'REFUSED';
    if ((a.created_by ?? null) !== author) return 'REFUSED';

    // 2. its versions: none or exactly v1, DRAFT, never reviewed or published
    const ver = await client
      .from('current_affairs_article_versions')
      .select('id, status, version_number, reviewed_by, published_at')
      .eq('article_id', articleId);
    if (ver.error) return 'FAILED';
    const versions = (ver.data || []) as Array<Record<string, unknown>>;
    if (versions.length > 1) return 'REFUSED';
    for (const v of versions) {
      if (v.status !== 'DRAFT' || v.version_number !== 1 || v.reviewed_by != null || v.published_at != null) return 'REFUSED';
    }

    // 3. review activity: any admin audit row for this article
    const audit = await client
      .from('admin_audit_logs')
      .select('id')
      .eq('target_entity', 'current_affair')
      .eq('target_id', articleId)
      .limit(1);
    if (audit.error) return 'FAILED';
    if ((audit.data || []).length > 0) return 'REFUSED';

    // 4. the one delete, repeating the article conditions
    let del = client
      .from('current_affairs_articles')
      .delete()
      .eq('id', articleId)
      .eq('status', 'DRAFT')
      .is('published_version_id', null)
      .is('published_at', null);
    del = author === null ? del.is('created_by', null) : del.eq('created_by', author);
    const res = await del.select('id');
    if (res.error) return 'FAILED';
    const gone = (res.data || []) as Array<Record<string, unknown>>;
    if (gone.length === 0) return 'REFUSED';
    if (gone.length === 1 && gone[0].id === articleId) return 'REMOVED';
    return 'FAILED';
  } catch {
    return 'FAILED';
  }
}
