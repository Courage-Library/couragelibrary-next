import React, { cache } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { Container } from '@/components/ui/legacy/container';
import { JsonLd } from '@/components/seo/json-ld';
import { CaErrorState } from '@/components/current-affairs/ca-states';
import { CaStoryRow } from '@/components/current-affairs/ca-story-row';
import '@/components/current-affairs/ca-student.css';
import { CurrentAffairsStudentService } from '@/services/current-affairs-student.service';
import { constructMetadata } from '@/lib/seo/metadata';
import { isSupportTicketsEnabled } from '@/lib/support/tickets';
import { SUPPORT_EMAIL } from '@/content/support';
import { categoryLabel, categoryTone, dayLabel, istToday, plainText, sourceTierLabel, splitFact } from '@/lib/current-affairs/student-view';
import { caBreadcrumbJsonLd, caDayPath, caStoryPath, newsArticleJsonLd, storyCrumbs, storyDates, storyMeta, CA_HUB_PATH } from '@/lib/current-affairs/student-seo';

/**
 * CA-8.3 story page (owner mockup "Story page"): category, headline, "Verified" (every story here passed review and was
 * published), the exams it matters for, key points, the key facts table, sources with their tier, lesson / practice
 * links, "Save to revise" (shown disabled, "Coming soon": wired in CA-8.4) and "Report an error".
 * Only a PUBLISHED article through its published-version pointer is rendered (CurrentAffairsStudentService.readStory);
 * a draft, an archived story or an unknown slug → 404; a failed read → the "Couldn't load" state (noindex), never a 404.
 * SEO: NewsArticle (dateModified moves with a correction) + BreadcrumbList; the generated share card next to this file.
 */
export const revalidate = 60;

interface ArticleReaderPageProps {
  params: Promise<{ slug: string }>;
}

const readStory = cache((slug: string) => CurrentAffairsStudentService.readStory(slug));
const readDay = cache((date: string) => CurrentAffairsStudentService.readDay(date));

export async function generateMetadata({ params }: ArticleReaderPageProps): Promise<Metadata> {
  const { slug } = await params;
  const res = await readStory(slug);
  if (res.state === 'error') return constructMetadata({ title: 'Current Affairs', noIndex: true });
  if (res.state !== 'ok') return constructMetadata({ title: 'Current Affairs story not found', noIndex: true });
  return constructMetadata(storyMeta(res.story));
}

function reportHref(slug: string): string {
  if (isSupportTicketsEnabled()) return '/help/tickets/new';
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Error in current affairs story: ${slug}`)}`;
}

export default async function CurrentAffairsArticleReaderPage({ params }: ArticleReaderPageProps) {
  const { slug } = await params;
  const res = await readStory(slug);
  if (res.state === 'missing') notFound();
  if (res.state === 'error') {
    return (
      <div className="cas-page" data-ca-page="story" data-ca-state="error">
        <Container className="max-w-3xl">
          <CaErrorState retryHref={caStoryPath(slug)} page />
        </Container>
      </div>
    );
  }

  const s = res.story;
  const day = await readDay(s.newsDate);
  const quizMockId = day.state === 'ok' ? day.quizMockId : null;
  const moreFromDay = day.state === 'ok' ? day.stories.filter((x) => x.slug !== s.slug).slice(0, 5) : [];
  const { published, modified } = storyDates(s);
  const corrected = s.versionNumber > 1 && Boolean(published && modified && modified > published);
  const facts = s.keyFacts.map(splitFact);
  const paragraphs = s.keyPoints.length ? [] : s.summaryMd.split(/\n\s*\n/).map(plainText).filter(Boolean);

  return (
    <div className="cas-page" data-ca-page="story" data-ca-state="ok">
      <JsonLd data={newsArticleJsonLd(s)} />
      <JsonLd data={caBreadcrumbJsonLd(storyCrumbs(s))} />
      <Container className="max-w-3xl">
        <nav aria-label="Breadcrumb">
          <ol className="cas-crumbs">
            <li>
              <Link href="/">Home</Link>
            </li>
            <li>
              <Link href={CA_HUB_PATH}>Current Affairs</Link>
            </li>
            <li>
              <Link href={caDayPath(s.newsDate)}>{dayLabel(s.newsDate)}</Link>
            </li>
          </ol>
        </nav>

        <article className="cas-panel cas-story" data-ca-story-page={s.slug}>
          <span className={`cas-tag cas-tag--${categoryTone(s.category)}`}>{categoryLabel(s.category)}</span>
          <h1 className="cas-story__h">{s.headline}</h1>
          <div className="cas-meta">
            <time dateTime={s.newsDate}>{dayLabel(s.newsDate)}</time>
            <span aria-hidden="true">·</span>
            <span className="cas-verified" data-ca-verified="">
              ✓ Verified
            </span>
            {s.exams.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span data-ca-exams="">For {s.exams.join(', ')}</span>
              </>
            )}
            {corrected && modified && (
              <>
                <span aria-hidden="true">·</span>
                <span data-ca-corrected="">
                  Updated <time dateTime={modified}>{dayLabel(istToday(Date.parse(modified)))}</time>
                </span>
              </>
            )}
          </div>

          {s.keyPoints.length > 0 ? (
            <>
              <h2 className="cas-h2">Key points</h2>
              <ul className="cas-kp" data-ca-key-points="">
                {s.keyPoints.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </>
          ) : (
            <div className="cas-body">
              {paragraphs.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          )}

          {facts.length > 0 && (
            <div className="cas-facts" data-ca-key-facts="">
              <table>
                <caption>Key facts for revision</caption>
                <tbody>
                  {facts.map((f, i) =>
                    f.label ? (
                      <tr key={i}>
                        <th scope="row">{f.label}</th>
                        <td>{f.value}</td>
                      </tr>
                    ) : (
                      <tr key={i}>
                        <td colSpan={2}>{f.value}</td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>
          )}

          {(s.lessons.length > 0 || quizMockId || s.questionCount > 0) && (
            <>
              <h2 className="cas-h2">Learn &amp; practice</h2>
              <div className="cas-rel" data-ca-learn="">
                {s.lessons.map((l) => (
                  <Link key={l.slug} href={`/articles/${l.slug}`}>
                    Lesson: {l.title}
                  </Link>
                ))}
                {quizMockId && <Link href={`/mock-tests/${quizMockId}`}>Daily quiz: {dayLabel(s.newsDate)}</Link>}
                {s.questionCount > 0 && <Link href="/practice">Practice questions</Link>}
              </div>
            </>
          )}

          <div className="cas-actions">
            <button type="button" className="cas-btn" disabled aria-describedby="cas-save-soon" data-ca-save="">
              Save to revise{' '}
              <span className="cas-soon" id="cas-save-soon">
                Coming soon
              </span>
            </button>
            <a href={reportHref(s.slug)} className="cas-btn" data-ca-report="">
              Report an error
            </a>
          </div>

          <div className="cas-src" data-ca-sources="">
            {s.sources.length > 0 ? (
              <>
                <span>{s.sources.length === 1 ? 'Source:' : 'Sources:'}</span>
                <ul>
                  {s.sources.map((src, i) => (
                    <li key={i}>
                      <a href={src.url} target="_blank" rel="noopener noreferrer">
                        {src.publisher || src.title}
                        {src.title && src.publisher ? `: ${src.title}` : ''}
                      </a>{' '}
                      ({sourceTierLabel(src.tier)})
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            <p style={{ margin: '6px 0 0' }}>Summary reviewed by Courage Library.</p>
          </div>
        </article>

        {moreFromDay.length > 0 && (
          <section aria-labelledby="cas-more" style={{ marginTop: 20 }}>
            <h2 id="cas-more" className="cas-h2">
              More from {dayLabel(s.newsDate)}
            </h2>
            <div className="cas-card">
              <ul className="cas-list">
                {moreFromDay.map((x) => (
                  <CaStoryRow key={x.id} story={x} />
                ))}
              </ul>
              <div className="cas-card__ft">
                <span />
                <Link href={caDayPath(s.newsDate)} className="cas-link">
                  All stories of {dayLabel(s.newsDate)} →
                </Link>
              </div>
            </div>
          </section>
        )}
      </Container>
    </div>
  );
}
