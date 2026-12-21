/**
 * The servable rule for a legacy (unit) learning document — one rule for every reader (the learning resolver, the
 * sitemap's /articles list). Pure: no client, no server-only import.
 *
 * True only for a PUBLISHED document whose current version is a published DB lesson (CA-3: content_format BLOCKS — the
 * legacy MDX path is retired, its versions are never served) and whose unit is active.
 * LEARN-CANONICAL L1 (decision 118): the sitemap lists /articles/<slug> only for rows this rule accepts (a non-servable format
 * would be a 404 in the sitemap).
 */
export function isServableDocumentRow(row: any): boolean {
  const unit = Array.isArray(row?.learning_units) ? row.learning_units[0] : row?.learning_units;
  const ver = Array.isArray(row?.current_version) ? row.current_version[0] : row?.current_version;
  return (
    row?.status === 'PUBLISHED' &&
    Boolean(row?.current_published_version_id) &&
    Boolean(ver) &&
    ver.id === row.current_published_version_id &&
    ver.is_published === true &&
    ver.review_status === 'PUBLISHED' &&
    ver.content_format === 'BLOCKS' &&
    Boolean(unit) &&
    unit.is_active !== false
  );
}
